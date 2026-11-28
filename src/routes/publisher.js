'use strict';
/**
 * لوحة الناشر: رفع التطبيقات، إدارة النسخ، متابعة الإحصاءات.
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const config = require('../config');
const { db } = require('../db');
const Q = require('../queries');
const auth = require('../auth');
const helpers = require('../helpers');
const { validateApk } = require('../apk');
const { checkImageSizes } = require('../uploads');
const { pick } = require('../i18n');

const router = express.Router();

router.use(auth.requireAuth);

const APK_REASON = {
  apk_empty: 'الملف فارغ',
  apk_too_large: 'الملف أكبر من الحد المسموح',
  apk_not_zip: 'الملف ليس أرشيف APK صحيح',
  apk_corrupt: 'الملف تالف',
  apk_no_manifest: 'لا يحتوي AndroidManifest.xml',
  apk_no_dex: 'لا يحتوي على classes.dex',
};

/** يحذف ملف APK مرفوض */
function cleanupApk(file) {
  if (!file) return;
  try {
    fs.unlinkSync(path.join(config.apkDir, path.basename(file.filename)));
  } catch {
    /* تجاهل */
  }
}

/* ---------- لوحة التحكم ---------- */
router.get('/', (req, res) => {
  const user = res.locals.user;
  const locale = req.locale;

  if (user.publisher_status !== 'approved' && user.role !== 'admin') {
    return res.render('publisher/request', {
      title: res.locals.t('pub_become_publisher'),
      page: 'publisher',
      requested: String(req.query.requested || '') === '1',
    });
  }

  const apps = Q.listApps({
    publisherId: user.id,
    status: 'all',
    sort: 'new',
    perPage: 200,
  }).apps.map((a) => ({
    ...a,
    title: pick({ ar: a.title_ar, en: a.title_en }, locale),
    rating: Q.ratingOf(a),
    downloadsLabel: helpers.formatCount(a.downloads, locale),
    updatedLabel: helpers.formatDate(a.updated_at, locale),
    latestVersion: a.latest_version || '—',
  }));

  const totalDownloads = apps.reduce((sum, a) => sum + a.downloads, 0);
  const avgRating = apps.length
    ? Math.round((apps.reduce((s, a) => s + a.rating, 0) / apps.length) * 10) / 10
    : 0;

  return res.render('publisher/dashboard', {
    title: res.locals.t('pub_dashboard'),
    apps,
    totalDownloads,
    avgRating,
    page: 'publisher',
  });
});

/* ---------- تطبيق جديد ---------- */
router.get('/apps/new', (req, res) => {
  res.render('publisher/app-form', {
    title: res.locals.t('pub_new_app'),
    mode: 'create',
    app: null,
    categories: Q.categories().map((c) => ({ ...c, name: pick({ ar: c.name_ar, en: c.name_en }, req.locale) })),
    error: null,
    page: 'publisher',
  });
});

/* ---------- إنشاء تطبيق ---------- */
router.post('/apps', async (req, res) => {
  const user = res.locals.user;
  const locale = req.locale;
  const b = req.body;

  const titleAr = String(b.title_ar || '').trim();
  const titleEn = String(b.title_en || '').trim();
  const packageName = String(b.package_name || '').trim();
  const categoryId = Number(b.category_id) || null;

  const fail = async (error, extra = {}) => {
    const apkFile = req.files && req.files.apk && req.files.apk[0];
    cleanupApk(apkFile);
    return res.status(400).render('publisher/app-form', {
      title: res.locals.t('pub_new_app'),
      mode: 'create',
      app: null,
      categories: Q.categories().map((c) => ({ ...c, name: pick({ ar: c.name_ar, en: c.name_en }, locale) })),
      error,
      values: b,
      ...extra,
    });
  };

  if (!titleAr && !titleEn) return fail('name_required');
  if (!helpers.isValidPackageName(packageName)) return fail('package_invalid');
  if (Q.appByPackage(packageName)) return fail('package_taken');
  if (!categoryId) return fail('category_required');

  const apkFile = req.files && req.files.apk && req.files.apk[0];
  if (!apkFile) return fail('apk_required');

  const check = await validateApk(apkFile.path, { maxBytes: config.maxApkBytes });
  if (!check.valid) return fail(`apk_invalid:${APK_REASON[check.reason] || check.reason}`);

  const iconFile = req.files && req.files.icon && req.files.icon[0];
  const shots = (req.files && req.files.screenshots) || [];
  const iconPath = iconFile
    ? `/uploads/icons/${path.basename(iconFile.filename)}`
    : '/static/img/app-placeholder.svg';

  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const appId = db
    .prepare(
      `INSERT INTO apps (package_name, title_ar, title_en, summary_ar, summary_en, description_ar, description_en,
                         category_id, publisher_id, icon, screenshots, website, privacy_policy, license, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)`
    )
    .run(
      packageName,
      titleAr,
      titleEn,
      String(b.summary_ar || '').trim(),
      String(b.summary_en || '').trim(),
      String(b.description_ar || '').trim(),
      String(b.description_en || '').trim(),
      categoryId,
      user.id,
      iconPath,
      JSON.stringify(shots.map((s) => `/uploads/screenshots/${path.basename(s.filename)}`)),
      String(b.website || '').trim(),
      String(b.privacy_policy || '').trim(),
      'free',
      now,
      now
    ).lastInsertRowid;

  db.prepare(
    `INSERT INTO app_versions (app_id, version, version_code, apk_file, apk_size, sha256, changelog_ar, changelog_en, min_android, status, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,'pending',?)`
  ).run(
    appId,
    String(b.version || '1.0.0').trim(),
    Number(b.version_code) || 1,
    apkFile.filename,
    apkFile.size,
    check.sha256,
    String(b.changelog_ar || '').trim(),
    String(b.changelog_en || '').trim(),
    String(b.min_android || '').trim(),
    now
  );

  return res.redirect(`/publisher/apps/${appId}?created=1`);
});

/* ---------- إدارة تطبيق ---------- */
router.get('/apps/:id', (req, res, next) => {
  const user = res.locals.user;
  const app = Q.appById(Number(req.params.id));
  if (!app) return next();
  if (app.publisher_id !== user.id && user.role !== 'admin') {
    return res.status(403).render('errors/403', { title: 'err_publisher_required', page: '' });
  }
  const locale = req.locale;
  const versions = Q.versionsOfApp(app.id).map((v) => ({
    ...v,
    sizeLabel: helpers.formatBytes(v.apk_size, locale),
    dateLabel: helpers.formatDate(v.created_at, locale),
  }));
  res.render('publisher/app-manage', {
    title: pick({ ar: app.title_ar, en: app.title_en }, locale),
    app: { ...app, title: pick({ ar: app.title_ar, en: app.title_en }, locale) },
    versions,
    created: String(req.query.created || '') === '1',
    saved: String(req.query.saved || '') === '1',
    versionAdded: String(req.query.version || '') === '1',
    error: null,
    page: 'publisher',
  });
});

/* ---------- تعديل بيانات التطبيق ---------- */
router.get('/apps/:id/edit', (req, res, next) => {
  const user = res.locals.user;
  const app = Q.appById(Number(req.params.id));
  if (!app) return next();
  if (app.publisher_id !== user.id && user.role !== 'admin') {
    return res.status(403).render('errors/403', { title: 'err_publisher_required', page: '' });
  }
  res.render('publisher/app-form', {
    title: res.locals.t('pub_edit'),
    mode: 'edit',
    app,
    categories: Q.categories().map((c) => ({ ...c, name: pick({ ar: c.name_ar, en: c.name_en }, req.locale) })),
    error: null,
    page: 'publisher',
  });
});

router.post('/apps/:id', async (req, res, next) => {
  const user = res.locals.user;
  const app = Q.appById(Number(req.params.id));
  if (!app) return next();
  if (app.publisher_id !== user.id && user.role !== 'admin') {
    return res.status(403).render('errors/403', { title: 'err_publisher_required', page: '' });
  }
  const b = req.body;
  const locale = req.locale;

  const iconFile = req.files && req.files.icon && req.files.icon[0];
  const shots = (req.files && req.files.screenshots) || [];
  const icon = iconFile ? `/uploads/icons/${path.basename(iconFile.filename)}` : app.icon;
  const screenshots = shots.length
    ? JSON.stringify(shots.map((s) => `/uploads/screenshots/${path.basename(s.filename)}`))
    : app.screenshots;

  db.prepare(
    `UPDATE apps SET title_ar=?, title_en=?, summary_ar=?, summary_en=?, description_ar=?, description_en=?,
        category_id=?, website=?, privacy_policy=?, icon=?, screenshots=?, updated_at=datetime('now')
     WHERE id=?`
  ).run(
    String(b.title_ar || '').trim(),
    String(b.title_en || '').trim(),
    String(b.summary_ar || '').trim(),
    String(b.summary_en || '').trim(),
    String(b.description_ar || '').trim(),
    String(b.description_en || '').trim(),
    Number(b.category_id) || app.category_id,
    String(b.website || '').trim(),
    String(b.privacy_policy || '').trim(),
    icon,
    screenshots,
    app.id
  );

  return res.redirect(`/publisher/apps/${app.id}?saved=1`);
});

/* ---------- رفع نسخة جديدة ---------- */
router.post('/apps/:id/versions', async (req, res, next) => {
  const user = res.locals.user;
  const app = Q.appById(Number(req.params.id));
  if (!app) return next();
  if (app.publisher_id !== user.id && user.role !== 'admin') {
    return res.status(403).render('errors/403', { title: 'err_publisher_required', page: '' });
  }

  const b = req.body;
  const apkFile = req.files && req.files.apk && req.files.apk[0];
  if (!apkFile) {
    return res.status(400).render('publisher/app-manage', {
      title: app.title_ar || app.title_en,
      app,
      versions: Q.versionsOfApp(app.id),
      error: 'apk_required',
      page: 'publisher',
    });
  }

  const check = await validateApk(apkFile.path, { maxBytes: config.maxApkBytes });
  if (!check.valid) {
    cleanupApk(apkFile);
    return res.status(400).render('publisher/app-manage', {
      title: app.title_ar || app.title_en,
      app,
      versions: Q.versionsOfApp(app.id),
      error: `apk_invalid:${APK_REASON[check.reason] || check.reason}`,
      page: 'publisher',
    });
  }

  const versionCode = Number(b.version_code) || 1;
  const existing = db
    .prepare('SELECT id FROM app_versions WHERE app_id = ? AND version_code = ?')
    .get(app.id, versionCode);
  if (existing) {
    cleanupApk(apkFile);
    return res.status(400).render('publisher/app-manage', {
      title: app.title_ar || app.title_en,
      app,
      versions: Q.versionsOfApp(app.id),
      error: 'version_code_taken',
      page: 'publisher',
    });
  }

  db.prepare(
    `INSERT INTO app_versions (app_id, version, version_code, apk_file, apk_size, sha256, changelog_ar, changelog_en, min_android, status)
     VALUES (?,?,?,?,?,?,?,?,?,'pending')`
  ).run(
    app.id,
    String(b.version || '').trim() || String(versionCode),
    versionCode,
    apkFile.filename,
    apkFile.size,
    check.sha256,
    String(b.changelog_ar || '').trim(),
    String(b.changelog_en || '').trim(),
    String(b.min_android || '').trim()
  );

  return res.redirect(`/publisher/apps/${app.id}?version=1`);
});

module.exports = router;
