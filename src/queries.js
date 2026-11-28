'use strict';
/**
 * طبقة الاستعلامات — كل الاستعلامات هنا مُعدّة (prepared) وآمنة من حقن SQL.
 */
const { db } = require('./db');
const { pagination, ratingOf } = require('./helpers');

/* ---------- التصنيفات ---------- */
const categories = () =>
  db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM apps a WHERE a.category_id = c.id AND a.status = 'live') AS apps_count
       FROM categories c ORDER BY c.sort, c.name_en`
    )
    .all();

const categoryBySlug = (slug) => db.prepare('SELECT * FROM categories WHERE slug = ?').get(slug);
const categoryById = (id) => db.prepare('SELECT * FROM categories WHERE id = ?').get(id);

/* ---------- التطبيقات ---------- */

const SORTS = {
  popular: 'a.downloads DESC, a.rating_count DESC, a.created_at DESC',
  new: 'a.created_at DESC',
  rating: '(CASE WHEN a.rating_count > 0 THEN CAST(a.rating_sum AS REAL) / a.rating_count ELSE 0 END) DESC, a.rating_count DESC',
  name: 'a.package_name ASC',
};

const APP_SELECT = `
  SELECT a.*, c.slug AS category_slug, c.name_ar AS category_ar, c.name_en AS category_en,
         c.icon AS category_icon,
         u.name AS publisher_name, u.email AS publisher_email, u.id AS publisher_uid,
         (SELECT v.version FROM app_versions v WHERE v.app_id = a.id AND v.status = 'live'
           ORDER BY v.version_code DESC, v.id DESC LIMIT 1) AS latest_version,
         (SELECT v.version_code FROM app_versions v WHERE v.app_id = a.id AND v.status = 'live'
           ORDER BY v.version_code DESC, v.id DESC LIMIT 1) AS latest_version_code,
         (SELECT v.apk_size FROM app_versions v WHERE v.app_id = a.id AND v.status = 'live'
           ORDER BY v.version_code DESC, v.id DESC LIMIT 1) AS latest_size,
         (SELECT v.sha256 FROM app_versions v WHERE v.app_id = a.id AND v.status = 'live'
           ORDER BY v.version_code DESC, v.id DESC LIMIT 1) AS latest_sha256,
         (SELECT v.min_android FROM app_versions v WHERE v.app_id = a.id AND v.status = 'live'
           ORDER BY v.version_code DESC, v.id DESC LIMIT 1) AS latest_min_android,
         (SELECT v.id FROM app_versions v WHERE v.app_id = a.id AND v.status = 'live'
           ORDER BY v.version_code DESC, v.id DESC LIMIT 1) AS latest_version_id,
         (SELECT v.changelog_ar FROM app_versions v WHERE v.app_id = a.id AND v.status = 'live'
           ORDER BY v.version_code DESC, v.id DESC LIMIT 1) AS latest_changelog_ar,
         (SELECT v.changelog_en FROM app_versions v WHERE v.app_id = a.id AND v.status = 'live'
           ORDER BY v.version_code DESC, v.id DESC LIMIT 1) AS latest_changelog_en,
         (SELECT COUNT(*) FROM favorites f WHERE f.app_id = a.id) AS favorites_count
  FROM apps a
  LEFT JOIN categories c ON c.id = a.category_id
  JOIN users u ON u.id = a.publisher_id`;

/**
 * قائمة التطبيقات مع بحث وتصفية وترقيم صفحات.
 */
function listApps({
  q = '',
  category = '',
  sort = 'popular',
  page = 1,
  perPage = 24,
  publisherId = null,
  status = 'live',
  featured = null,
  excludeId = null,
} = {}) {
  const where = [];
  const params = [];

  if (status !== 'all') {
    where.push('a.status = ?');
    params.push(status);
  }
  if (category) {
    where.push('c.slug = ?');
    params.push(category);
  }
  if (publisherId) {
    where.push('a.publisher_id = ?');
    params.push(publisherId);
  }
  if (featured !== null) {
    where.push('a.featured = ?');
    params.push(featured ? 1 : 0);
  }
  if (excludeId) {
    where.push('a.id <> ?');
    params.push(excludeId);
  }
  if (q && String(q).trim()) {
    const term = `%${String(q).trim()}%`;
    where.push('(a.package_name LIKE ? OR a.title_ar LIKE ? OR a.title_en LIKE ? OR a.summary_ar LIKE ? OR a.summary_en LIKE ? OR u.name LIKE ?)');
    params.push(term, term, term, term, term, term);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const orderSql = SORTS[sort] || SORTS.popular;

  const total = db
    .prepare(
      `SELECT COUNT(*) AS n FROM apps a LEFT JOIN categories c ON c.id = a.category_id JOIN users u ON u.id = a.publisher_id ${whereSql}`
    )
    .get(...params).n;

  const pageInfo = pagination({ total, page, perPage });
  const rows = db
    .prepare(`${APP_SELECT} ${whereSql} ORDER BY ${orderSql} LIMIT ? OFFSET ?`)
    .all(...params, perPage, (pageInfo.current - 1) * perPage);

  return { apps: rows, total, ...pageInfo };
}

const appByPackage = (pkg) => db.prepare(`${APP_SELECT} WHERE a.package_name = ?`).get(pkg);
const appById = (id) => db.prepare(`${APP_SELECT} WHERE a.id = ?`).get(id);

/* ---------- النسخ ---------- */
const versionsOfApp = (appId) =>
  db
    .prepare(
      `SELECT * FROM app_versions WHERE app_id = ? ORDER BY version_code DESC, id DESC`
    )
    .all(appId);

const liveVersion = (appId) =>
  db
    .prepare(
      `SELECT * FROM app_versions WHERE app_id = ? AND status = 'live' ORDER BY version_code DESC, id DESC LIMIT 1`
    )
    .get(appId);

const versionById = (id) => db.prepare('SELECT * FROM app_versions WHERE id = ?').get(id);

/** هل there نسخة أحدث من المعروفة للعميل؟ */
const hasNewerVersion = (appId, versionCode) => {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM app_versions WHERE app_id = ? AND status = 'live' AND version_code > ?`
    )
    .get(appId, Number(versionCode) || 0);
  return row.n > 0;
};

/* ---------- التقييمات ---------- */
const reviewsOfApp = (appId, limit = 50) =>
  db
    .prepare(
      `SELECT r.*, u.name AS user_name FROM reviews r JOIN users u ON u.id = r.user_id
       WHERE r.app_id = ? ORDER BY r.created_at DESC LIMIT ?`
    )
    .all(appId, limit);

const reviewOfUser = (appId, userId) =>
  db.prepare('SELECT * FROM reviews WHERE app_id = ? AND user_id = ?').get(appId, userId);

const ratingBreakdown = (appId) =>
  db
    .prepare('SELECT rating, COUNT(*) AS n FROM reviews WHERE app_id = ? GROUP BY rating')
    .all(appId);

/* ---------- المفضلة ---------- */
const favoritesOfUser = (userId) =>
  db
    .prepare(
      `SELECT a.*, c.slug AS category_slug, c.name_ar AS category_ar, c.name_en AS category_en,
              c.icon AS category_icon, u.name AS publisher_name, u.id AS publisher_uid,
              fav.created_at AS favorited_at,
              (SELECT v.version FROM app_versions v WHERE v.app_id = a.id AND v.status='live'
                ORDER BY v.version_code DESC, id DESC LIMIT 1) AS latest_version,
              (SELECT v.version_code FROM app_versions v WHERE v.app_id = a.id AND v.status='live'
                ORDER BY v.version_code DESC, id DESC LIMIT 1) AS latest_version_code
       FROM favorites fav
       JOIN apps a ON a.id = fav.app_id
       LEFT JOIN categories c ON c.id = a.category_id
       JOIN users u ON u.id = a.publisher_id
       WHERE fav.user_id = ?
       ORDER BY fav.created_at DESC`
    )
    .all(userId);

const isFavorite = (userId, appId) =>
  !!db.prepare('SELECT 1 FROM favorites WHERE user_id = ? AND app_id = ?').get(userId, appId);

const addFavorite = (userId, appId) =>
  db
    .prepare('INSERT OR IGNORE INTO favorites (user_id, app_id) VALUES (?, ?)')
    .run(userId, appId);

const removeFavorite = (userId, appId) =>
  db.prepare('DELETE FROM favorites WHERE user_id = ? AND app_id = ?').run(userId, appId);

/* ---------- التحميلات ---------- */
const incrementDownloads = (appId, userId = null, source = 'web') => {
  db.prepare('UPDATE apps SET downloads = downloads + 1 WHERE id = ?').run(appId);
  db.prepare('INSERT INTO download_events (app_id, user_id, source) VALUES (?, ?, ?)').run(
    appId,
    userId,
    source
  );
};

const downloadEventsByDay = (days = 14) =>
  db
    .prepare(
      `SELECT date(created_at) AS day, COUNT(*) AS n FROM download_events
       WHERE created_at >= datetime('now', ?) GROUP BY day ORDER BY day`
    )
    .all(`-${days} days`);

const topAppsByDownloads = (limit = 6) =>
  db.prepare(`${APP_SELECT} WHERE a.status = 'live' ORDER BY a.downloads DESC LIMIT ?`).all(limit);

const newestApps = (limit = 6) =>
  db.prepare(`${APP_SELECT} WHERE a.status = 'live' ORDER BY a.created_at DESC LIMIT ?`).all(limit);

const featuredApps = (limit = 6) =>
  db.prepare(`${APP_SELECT} WHERE a.status = 'live' AND a.featured = 1 ORDER BY a.downloads DESC LIMIT ?`).all(limit);

/* ---------- الإحصاءات ---------- */
const stats = () => {
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  return {
    apps: one("SELECT COUNT(*) AS n FROM apps WHERE status = 'live'").n,
    appsTotal: one('SELECT COUNT(*) AS n FROM apps').n,
    pending: one("SELECT COUNT(*) AS n FROM apps WHERE status = 'pending'").n,
    publishers: one("SELECT COUNT(*) AS n FROM users WHERE publisher_status = 'approved'").n,
    publisherRequests: one("SELECT COUNT(*) AS n FROM users WHERE publisher_status = 'pending'").n,
    users: one('SELECT COUNT(*) AS n FROM users').n,
    downloads: one('SELECT COALESCE(SUM(downloads),0) AS n FROM apps').n,
    reviews: one('SELECT COUNT(*) AS n FROM reviews').n,
    versions: one('SELECT COUNT(*) AS n FROM app_versions').n,
  };
};

/* ---------- لوحة الإدارة ---------- */
const pendingApps = () =>
  db
    .prepare(`${APP_SELECT} WHERE a.status = 'pending' ORDER BY a.created_at ASC`)
    .all();

/**
 * كل التطبيقات — نسخة خفيفة مخصّصة لجدول لوحة الإدارة.
 * لا تجلب الأوصاف ولا الاستعلامات الفرعية (الفرز الفرعي) حتى تبقى الصفحة
 * سريعة وخفيفة الذاكرة عند وجود آلاف التطبيقات المستوردة من F-Droid.
 */
const allApps = () =>
  db
    .prepare(
      `SELECT a.id, a.package_name, a.title_ar, a.title_en, a.icon, a.status, a.featured,
              a.downloads, a.created_at, a.updated_at, a.source, u.name AS publisher_name
         FROM apps a JOIN users u ON u.id = a.publisher_id
        ORDER BY a.created_at DESC`
    )
    .all();

const allUsers = () =>
  db
    .prepare(
      `SELECT u.*, (SELECT COUNT(*) FROM apps a WHERE a.publisher_id = u.id) AS apps_count,
              (SELECT COUNT(*) FROM apps a WHERE a.publisher_id = u.id AND a.status='live') AS live_apps
       FROM users u ORDER BY u.created_at DESC`
    )
    .all();

const publisherRequests = () =>
  db
    .prepare("SELECT * FROM users WHERE publisher_status = 'pending' ORDER BY created_at ASC")
    .all();

module.exports = {
  categories,
  categoryBySlug,
  categoryById,
  listApps,
  appByPackage,
  appById,
  versionsOfApp,
  liveVersion,
  versionById,
  hasNewerVersion,
  reviewsOfApp,
  reviewOfUser,
  ratingBreakdown,
  favoritesOfUser,
  isFavorite,
  addFavorite,
  removeFavorite,
  incrementDownloads,
  downloadEventsByDay,
  topAppsByDownloads,
  newestApps,
  featuredApps,
  stats,
  pendingApps,
  allApps,
  allUsers,
  publisherRequests,
  ratingOf,
};
