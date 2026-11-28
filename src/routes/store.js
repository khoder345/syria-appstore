'use strict';
/**
 * واجهة المتجر العامة: الصفحة الرئيسية، التصفح، صفحة التطبيق، التحميل.
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const config = require('../config');
const Q = require('../queries');
const { db } = require('../db');
const { pick } = require('../i18n');
const helpers = require('../helpers');

const router = express.Router();

/** يحوّل صف التطبيق لكائن العرض النهائي */
function decorate(app, locale) {
  const title = pick({ ar: app.title_ar, en: app.title_en }, locale);
  const summary = pick({ ar: app.summary_ar, en: app.summary_en }, locale);
  const rating = Q.ratingOf(app);
  return {
    ...app,
    title,
    summary,
    description: pick({ ar: app.description_ar, en: app.description_en }, locale),
    rating,
    downloadsLabel: helpers.formatCount(app.downloads, locale),
    sizeLabel: helpers.formatBytes(app.latest_size || 0, locale),
    updatedLabel: helpers.formatDate(app.updated_at, locale),
    publishedLabel: helpers.formatDate(app.created_at, locale),
    categoryLabel: pick({ ar: app.category_ar, en: app.category_en }, locale),
    iconUrl: app.icon || '/static/img/app-placeholder.svg',
    screenshotsList: (() => {
      try {
        const list = JSON.parse(app.screenshots || '[]');
        return Array.isArray(list) ? list : [];
      } catch {
        return [];
      }
    })(),
  };
}

router.get('/', (req, res) => {
  const locale = req.locale;
  const featured = Q.featuredApps(4).map((a) => decorate(a, locale));
  const top = Q.topAppsByDownloads(8).map((a) => decorate(a, locale));
  const newest = Q.newestApps(8).map((a) => decorate(a, locale));
  const cats = Q.categories().map((c) => ({
    ...c,
    name: pick({ ar: c.name_ar, en: c.name_en }, locale),
    countLabel: helpers.formatCount(c.apps_count, locale),
  }));
  const stats = Q.stats();

  res.render('home', {
    title: `${config.siteName} — ${res.locals.t('site_tagline')}`,
    featured,
    top,
    newest,
    cats,
    stats,
    page: 'home',
  });
});

router.get('/browse', (req, res) => {
  const locale = req.locale;
  const q = String(req.query.q || '').trim();
  const category = String(req.query.category || '').trim();
  const sort = ['popular', 'new', 'rating', 'name'].includes(req.query.sort) ? req.query.sort : 'popular';
  const page = Math.max(1, Number(req.query.page) || 1);

  const result = Q.listApps({ q, category, sort, page, perPage: 24, status: 'live' });
  const cats = Q.categories().map((c) => ({
    ...c,
    name: pick({ ar: c.name_ar, en: c.name_en }, locale),
    countLabel: helpers.formatCount(c.apps_count, locale),
  }));

  res.render('browse', {
    title: q ? `${q} — ${res.locals.t('browse_title')}` : res.locals.t('browse_title'),
    apps: result.apps.map((a) => decorate(a, locale)),
    result,
    cats,
    q,
    category,
    sort,
    page: 'browse',
  });
});

router.get('/category/:slug', (req, res) => {
  const cat = Q.categoryBySlug(req.params.slug);
  if (!cat) return res.status(404).render('errors/404', { title: 'err_404_title', page: '' });
  return res.redirect(`/browse?category=${encodeURIComponent(cat.slug)}`);
});

router.get('/app/:package', (req, res, next) => {
  const locale = req.locale;
  const app = Q.appByPackage(req.params.package);
  if (!app) return next();
  // التطبيقات غير المنشورة تظهر للناشر صاحبها وللمدير فقط
  if (app.status !== 'live') {
    const viewer = res.locals.user;
    const allowed =
      viewer && (viewer.role === 'admin' || viewer.id === app.publisher_id);
    if (!allowed) return next();
  }

  const versions = Q.versionsOfApp(app.id).map((v) => ({
    ...v,
    sizeLabel: helpers.formatBytes(v.apk_size, locale),
    dateLabel: helpers.formatDate(v.created_at, locale),
    changelog: pick({ ar: v.changelog_ar, en: v.changelog_en }, locale),
  }));

  const reviews = Q.reviewsOfApp(app.id, 30).map((r) => ({
    ...r,
    dateLabel: helpers.formatDate(r.created_at, locale),
  }));

  const breakdown = Q.ratingBreakdown(app.id).reduce((acc, r) => {
    acc[r.rating] = r.n;
    return acc;
  }, {});

  const similar = Q.listApps({
    category: app.category_slug,
    perPage: 8,
    status: 'live',
    excludeId: app.id,
  }).apps.map((a) => decorate(a, locale));

  const myReview = res.locals.user ? Q.reviewOfUser(app.id, res.locals.user.id) : null;
  const favorite = res.locals.user ? Q.isFavorite(res.locals.user.id, app.id) : false;

  res.render('app', {
    title: `${decorate(app, locale).title} — ${config.siteName}`,
    app: decorate(app, locale),
    versions,
    reviews,
    breakdown,
    similar,
    myReview,
    favorite,
    page: 'app',
  });
});

router.get('/app/:package/install', (req, res, next) => {
  const locale = req.locale;
  const app = Q.appByPackage(req.params.package);
  if (!app) return next();
  if (app.status !== 'live') {
    const viewer = res.locals.user;
    const allowed =
      viewer && (viewer.role === 'admin' || viewer.id === app.publisher_id);
    if (!allowed) return next();
  }
  const version = Q.liveVersion(app.id);
  res.render('install', {
    title: `${res.locals.t('app_install_guide')} — ${decorate(app, locale).title}`,
    app: decorate(app, locale),
    version: version ? { ...version, sizeLabel: helpers.formatBytes(version.apk_size, locale) } : null,
    page: 'app',
  });
});

/** تنزيل ملف APK — محلياً من مجلد الرفع، أو تحويلاً مباشراً لمستودع المصدر */
router.get('/app/:package/download', (req, res, next) => {
  const app = Q.appByPackage(req.params.package);
  if (!app) return next();

  /* نسخة محددة عبر ?version=، وإلا فأحدث نسخة منشورة */
  let version = null;
  const wanted = Number(req.query.version);
  if (Number.isFinite(wanted) && wanted > 0) {
    version = db
      .prepare("SELECT * FROM app_versions WHERE app_id = ? AND status = 'live' AND version_code = ?")
      .get(app.id, wanted);
  }
  if (!version) version = Q.liveVersion(app.id);
  if (!version) {
    return res.status(404).render('errors/404', { title: 'err_not_found', page: '' });
  }

  Q.incrementDownloads(app.id, res.locals.user ? res.locals.user.id : null, req.query.source || 'web');

  /* تطبيقات F-Droid: apk_file رابط مباشر في مستودع المصدر */
  if (/^https?:\/\//i.test(version.apk_file || '')) {
    return res.redirect(302, version.apk_file);
  }

  const file = path.join(config.apkDir, path.basename(version.apk_file));
  if (!fs.existsSync(file)) {
    return res.status(404).render('errors/404', { title: 'err_not_found', page: '' });
  }
  res.download(file, `${app.package_name}-${version.version}.apk`);
});

/** صفحة الفئات */
router.get('/categories', (req, res) => {
  const locale = req.locale;
  const cats = Q.categories().map((c) => {
    const sample = Q.listApps({ category: c.slug, perPage: 6, status: 'live' }).apps.map((a) => decorate(a, locale));
    return {
      ...c,
      name: pick({ ar: c.name_ar, en: c.name_en }, locale),
      countLabel: helpers.formatCount(c.apps_count, locale),
      sample,
    };
  });
  res.render('categories', {
    title: res.locals.t('nav_categories'),
    cats,
    page: 'categories',
  });
});

module.exports = router;
