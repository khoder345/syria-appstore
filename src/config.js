'use strict';
/**
 * إعدادات التطبيق — تُقرأ من متغيرات البيئة أو ملف .env
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');

// قارئ .env بسيط (بدون اعتماديات خارجية)
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile(path.join(ROOT, '.env'));

const DATA_DIR = path.join(ROOT, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const APK_DIR = path.join(UPLOAD_DIR, 'apk');
const ICON_DIR = path.join(UPLOAD_DIR, 'icons');
const SHOT_DIR = path.join(UPLOAD_DIR, 'screenshots');
const PUBLIC_DIR = path.join(ROOT, 'public');

for (const dir of [DATA_DIR, UPLOAD_DIR, APK_DIR, ICON_DIR, SHOT_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const config = {
  root: ROOT,
  port: Number(process.env.PORT || 3000),
  sessionSecret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  siteUrl: (process.env.SITE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, ''),
  siteName: process.env.SITE_NAME || 'متجر',
  siteNameEn: process.env.SITE_NAME_EN || 'Matjar',
  dbPath: path.resolve(ROOT, process.env.DB_PATH || './data/matjar.db'),
  maxApkBytes: Number(process.env.MAX_APK_MB || 200) * 1024 * 1024,
  maxIconBytes: Number(process.env.MAX_ICON_MB || 4) * 1024 * 1024,
  signingKey: process.env.SIGNING_KEY || 'dev-signing-key',
  dataDir: DATA_DIR,
  uploadDir: UPLOAD_DIR,
  apkDir: APK_DIR,
  iconDir: ICON_DIR,
  shotDir: SHOT_DIR,
  publicDir: PUBLIC_DIR,
  viewsDir: path.join(ROOT, 'views'),
  localesDir: path.join(ROOT, 'src', 'locales'),
  isProd: process.env.NODE_ENV === 'production',
};

module.exports = config;
