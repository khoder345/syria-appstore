'use strict';
/**
 * طبقة قاعدة البيانات (SQLite عبر better-sqlite3)
 * كل الاستعلامات تستخدم prepared statements — لا يوجد تركيب نصي للاستعلام.
 */
const Database = require('better-sqlite3');
const config = require('./config');

const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'user',      -- user | publisher | admin
  publisher_status TEXT NOT NULL DEFAULT 'none',   -- none | pending | approved | rejected
  bio           TEXT DEFAULT '',
  website       TEXT DEFAULT '',
  banned        INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_login    TEXT
);

CREATE TABLE IF NOT EXISTS categories (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  slug     TEXT NOT NULL UNIQUE,
  name_ar  TEXT NOT NULL,
  name_en  TEXT NOT NULL,
  icon     TEXT NOT NULL DEFAULT '📦',
  sort     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS apps (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  package_name   TEXT NOT NULL UNIQUE,
  title_ar       TEXT DEFAULT '',
  title_en       TEXT DEFAULT '',
  summary_ar     TEXT DEFAULT '',
  summary_en     TEXT DEFAULT '',
  description_ar TEXT DEFAULT '',
  description_en TEXT DEFAULT '',
  category_id    INTEGER REFERENCES categories(id),
  publisher_id   INTEGER NOT NULL REFERENCES users(id),
  icon           TEXT DEFAULT '',
  screenshots    TEXT NOT NULL DEFAULT '[]',
  website        TEXT DEFAULT '',
  privacy_policy TEXT DEFAULT '',
  license        TEXT DEFAULT 'free',
  status         TEXT NOT NULL DEFAULT 'pending',   -- pending | live | rejected | suspended
  status_note    TEXT DEFAULT '',
  featured       INTEGER NOT NULL DEFAULT 0,
  downloads      INTEGER NOT NULL DEFAULT 0,
  rating_sum     INTEGER NOT NULL DEFAULT 0,
  rating_count   INTEGER NOT NULL DEFAULT 0,
  source         TEXT NOT NULL DEFAULT '',          -- '' | fdroid
  source_categories TEXT NOT NULL DEFAULT '',       -- تصنيفات المصدر الأصلية
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS app_versions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id      INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  version     TEXT NOT NULL,
  version_code INTEGER NOT NULL DEFAULT 1,
  apk_file    TEXT NOT NULL,
  apk_size    INTEGER NOT NULL DEFAULT 0,
  sha256      TEXT DEFAULT '',
  changelog_ar TEXT DEFAULT '',
  changelog_en TEXT DEFAULT '',
  min_android TEXT DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'pending',        -- pending | live | rejected
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS reviews (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id     INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating     INTEGER NOT NULL,
  title      TEXT DEFAULT '',
  body       TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (app_id, user_id)
);

CREATE TABLE IF NOT EXISTS favorites (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id     INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, app_id)
);

CREATE TABLE IF NOT EXISTS download_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id     INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  source     TEXT NOT NULL DEFAULT 'web',            -- web | api | update
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_apps_status     ON apps(status);
CREATE INDEX IF NOT EXISTS idx_apps_category   ON apps(category_id);
CREATE INDEX IF NOT EXISTS idx_apps_publisher  ON apps(publisher_id);
CREATE INDEX IF NOT EXISTS idx_apps_source     ON apps(source);
CREATE INDEX IF NOT EXISTS idx_versions_app    ON app_versions(app_id);
CREATE INDEX IF NOT EXISTS idx_reviews_app     ON reviews(app_id);
CREATE INDEX IF NOT EXISTS idx_downloads_app   ON download_events(app_id);
`);

/* ---------- ترحيلات تخطيطية آمنة (للقواعد المنشأة سابقاً) ---------- */
/** يضيف عموداً إن لم يكن موجوداً — لا يمسّ البيانات القائمة */
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
ensureColumn('apps', 'source', "TEXT NOT NULL DEFAULT ''");
ensureColumn('apps', 'source_categories', "TEXT NOT NULL DEFAULT ''");

/* ---------- إعدادات مخزّنة ---------- */
const setSettingStmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
function setSetting(key, value) {
  setSettingStmt.run(key, String(value));
}
function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

module.exports = { db, setSetting, getSetting };
