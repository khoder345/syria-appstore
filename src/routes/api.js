'use strict';
/**
 * واجهة المطورين (API v1) — JSON.
 * الهدف الأساسي: تمكين تطبيق المستخدم من فحص التحديثات تلقائياً.
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const config = require('../config');
const Q = require('../queries');
const helpers = require('../helpers');
const { pick } = require('../i18n');

const router = express.Router();

/** يحوّل التطبيق لكائن JSON موحّد */
function appJson(app, locale = 'ar') {
  const version = Q.liveVersion(app.id);
  return {
    package_name: app.package_name,
    title: pick({ ar: app.title_ar, en: app.title_en }, locale),
    summary: pick({ ar: app.summary_ar, en: app.summary_en }, locale),
    description: pick({ ar: app.description_ar, en: app.description_en }, locale),
    developer: app.publisher_name,
    category: app.category_slug,
    icon: app.icon,
    screenshots: JSON.parse(app.screenshots || '[]'),
    source: app.source || '',
    source_categories: app.source_categories ? String(app.source_categories).split(',').map((s) => s.trim()).filter(Boolean) : [],
    rating: Q.ratingOf(app),
    ratings_count: app.rating_count,
    downloads: app.downloads,
    latest_version: version
      ? {
          version: version.version,
          version_code: version.version_code,
          size: version.apk_size,
          min_android: version.min_android,
          sha256: version.sha256,
          changelog: pick({ ar: version.changelog_ar, en: version.changelog_en }, locale),
          released_at: version.created_at,
          url: `${config.siteUrl}/app/${encodeURIComponent(app.package_name)}/download?source=api`,
          direct_url: /^https?:\/\//i.test(version.apk_file || '') ? version.apk_file : '',
        }
      : null,
    updated_at: app.updated_at,
  };
}

/* ---------- قائمة التطبيقات ---------- */
router.get('/apps', (req, res) => {
  const locale = req.get('accept-language')?.startsWith('en') ? 'en' : 'ar';
  const limit = Math.min(100, Number(req.query.limit) || 30);
  const offset = Number(req.query.offset) || 0;
  const q = String(req.query.q || '').trim();
  const category = String(req.query.category || '').trim();
  const sort = ['popular', 'new', 'rating', 'name'].includes(req.query.sort) ? req.query.sort : 'popular';

  const result = Q.listApps({ q, category, sort, page: 1, perPage: limit, status: 'live' });
  const apps = result.apps.slice(offset, offset + limit).map((a) => appJson(a, locale));

  res.json({
    total: result.total,
    offset,
    limit,
    count: apps.length,
    apps,
  });
});

/* ---------- تطبيق واحد ---------- */
router.get('/apps/:package', (req, res) => {
  const locale = req.get('accept-language')?.startsWith('en') ? 'en' : 'ar';
  const app = Q.appByPackage(req.params.package);
  if (!app) return res.status(404).json({ error: 'not_found', package_name: req.params.package });
  return res.json(appJson(app, locale));
});

/* ---------- سجل النسخ ---------- */
router.get('/apps/:package/versions', (req, res) => {
  const app = Q.appByPackage(req.params.package);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const versions = Q.versionsOfApp(app.id)
    .filter((v) => v.status === 'live')
    .map((v) => ({
      version: v.version,
      version_code: v.version_code,
      size: v.apk_size,
      sha256: v.sha256,
      min_android: v.min_android,
      released_at: v.created_at,
      url: `${config.siteUrl}/app/${encodeURIComponent(app.package_name)}/download?source=api`,
      direct_url: /^https?:\/\//i.test(v.apk_file || '') ? v.apk_file : '',
    }));
  res.json({ package_name: app.package_name, versions });
});

/**
 * فحص التحديث — هذا أهم نقطة في الواجهة:
 * GET /api/v1/apps/:package/update?versionCode=12
 */
router.get('/apps/:package/update', (req, res) => {
  const app = Q.appByPackage(req.params.package);
  if (!app) return res.status(404).json({ error: 'not_found' });

  const version = Q.liveVersion(app.id);
  if (!version) {
    return res.json({
      package_name: app.package_name,
      update_available: false,
      reason: 'no_published_version',
    });
  }

  const current = Number(req.query.versionCode || req.query.version_code || 0);
  const updateAvailable = Q.hasNewerVersion(app.id, current);
  const locale = req.get('accept-language')?.startsWith('en') ? 'en' : 'ar';

  res.json({
    package_name: app.package_name,
    update_available: updateAvailable,
    current_version_code: current,
    latest: {
      version: version.version,
      version_code: version.version_code,
      size: version.apk_size,
      sha256: version.sha256,
      min_android: version.min_android,
      changelog: pick({ ar: version.changelog_ar, en: version.changelog_en }, locale),
      released_at: version.created_at,
      url: `${config.siteUrl}/app/${encodeURIComponent(app.package_name)}/download?source=update`,
    },
  });
});

/* ---------- التصنيفات ---------- */
router.get('/categories', (req, res) => {
  res.json({
    categories: Q.categories().map((c) => ({
      slug: c.slug,
      name: { ar: c.name_ar, en: c.name_en },
      icon: c.icon,
      apps_count: c.apps_count,
    })),
  });
});

/* ---------- إحصاءات ---------- */
router.get('/stats', (req, res) => {
  const stats = Q.stats();
  res.json({
    apps: stats.apps,
    downloads: stats.downloads,
    publishers: stats.publishers,
    reviews: stats.reviews,
  });
});

module.exports = router;
