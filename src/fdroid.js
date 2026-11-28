'use strict';
/**
 * وحدة الاستيراد التلقائي من فهرس F-Droid الرسمي
 * =============================================================================
 * تجلب فهرس F-Droid الرسمي (index-v2.json) وتستخرج منه آلاف التطبيقات والألعاب
 * مع أيقوناتها وأوصافها ولقطات الشاشة وروابط تحميلها المباشرة، ثم تحفظها
 * في قاعدة بيانات المتجر بنفس مخطط `apps` / `app_versions` المستخدم أصلاً.
 *
 * مبادئ التصميم (متوافقة مع استضافة Render المجانية — 512MB RAM):
 *  - البثّ التدفقي: الفهرس (~75 ميغابايت) يُقرأ ويُحلَّل قطعةً قطعة عبر
 *    `json-stream.js`، فلا يُحمَّل كاملاً في الذاكرة أبداً.
 *  - لا تُحمَّل ملفات APK: روابط التحميل تشير مباشرة إلى مستودع F-Droid
 *    الرسمي، فلا يستهلك الخادم أي مساحة إضافية ولا يبطئ نفسه.
 *  - الإدخال على دفعات داخل معاملات (transactions) محدودة الحجم.
 *  - العملية idempotent: إعادة التشغيل تُحدّث البيانات ولا تُكرّرها.
 *
 * التشغيل:
 *   npm run import:fdroid          استيراد (أو تحديث) بيانات F-Droid
 *   npm run import:fdroid -- --limit 5000
 */

const https = require('https');
const { URL } = require('url');
const config = require('./config');
const { db, setSetting, getSetting } = require('./db');
const { streamJsonObject } = require('./json-stream');

/* =========================================================
   1. الإعدادات
   ========================================================= */
const REPO_BASE = (process.env.FDROID_REPO_BASE || 'https://f-droid.org/repo').replace(/\/+$/, '');
const INDEX_URL = process.env.FDROID_INDEX_URL || `${REPO_BASE}/index-v2.json`;
const LIMIT = Math.max(0, Number(process.env.FDROID_LIMIT || 3000));
const TIMEOUT_MS = Number(process.env.FDROID_TIMEOUT_MS || 120000);
const MAX_VERSIONS_PER_APP = Math.max(1, Number(process.env.FDROID_VERSIONS || 3));
/* حد أدنى من التطبيقات لكل تصنيف من تصنيفات F-Droid حتى لا يُهمَل تصنيف صغير */
const MIN_PER_CATEGORY = 8;
const PUBLISHER_EMAIL = process.env.FDROID_PUBLISHER_EMAIL || 'fdroid@matjar.local';

/* =========================================================
   2. تصنيفات المتجر — مطابقة تصنيفات F-Droid (116 تصنيفاً)
   ========================================================= */
const CATEGORY_MAP = {
  // أدوات
  System: 'tools',
  Navigation: 'tools',
  'Keyboard & IME': 'tools',
  Launcher: 'tools',
  Timer: 'tools',
  'Cloud Storage & File Sync': 'tools',
  Calculator: 'tools',
  'Remote Controller': 'tools',
  'File Transfer': 'tools',
  Weather: 'tools',
  Download: 'tools',
  'Alarm Clock': 'tools',
  Clock: 'tools',
  'Location Tracker & Sharer': 'tools',
  Notification: 'tools',
  'Network Analyzer': 'tools',
  'Public Transport': 'tools',
  'Emergency Action': 'tools',
  Browser: 'tools',
  'App Store & Updater': 'tools',
  Battery: 'tools',
  Flashlight: 'tools',
  Stopwatch: 'tools',
  'Unit Convertor': 'tools',
  'Code & Forge': 'tools',
  Volume: 'tools',
  OCR: 'tools',
  'App Manager': 'tools',
  // تواصل
  Internet: 'communication',
  Connectivity: 'communication',
  'Phone & SMS': 'communication',
  Messaging: 'communication',
  'Social Network': 'communication',
  'Voice & Video Chat': 'communication',
  Email: 'communication',
  Forum: 'communication',
  'AI Chat': 'communication',
  Contact: 'communication',
  Push: 'communication',
  // وسائط
  Multimedia: 'media',
  'Online Media Player': 'media',
  'Local Media Player': 'media',
  Graphics: 'media',
  Wallpaper: 'media',
  News: 'media',
  Camera: 'media',
  Recorder: 'media',
  Draw: 'media',
  Gallery: 'media',
  Podcast: 'media',
  Radio: 'media',
  'Text to Speech': 'media',
  Lyrics: 'media',
  'Ambient Sound': 'media',
  Theming: 'media',
  // تعليم
  'Science & Education': 'education',
  Reading: 'education',
  'Translation & Dictionary': 'education',
  'Ebook Reader': 'education',
  Religion: 'education',
  'Music Practice Tool': 'education',
  Audiobook: 'education',
  // إنتاجية
  'Sports & Health': 'productivity',
  Writing: 'productivity',
  Note: 'productivity',
  Task: 'productivity',
  'Health Manager': 'productivity',
  Workout: 'productivity',
  'Calendar & Agenda': 'productivity',
  'Habit Tracker': 'productivity',
  'Time Tracker': 'productivity',
  Schedule: 'productivity',
  Diet: 'productivity',
  Inventory: 'productivity',
  'Digital Wellbeing': 'productivity',
  Bookmark: 'productivity',
  'Shopping List': 'productivity',
  'Text Editor': 'productivity',
  Meditation: 'productivity',
  Medication: 'productivity',
  'Mental Health': 'productivity',
  'Recipe Manager': 'productivity',
  // ألعاب
  'Puzzle Game': 'games',
  'Game Helper': 'games',
  'Board Game': 'games',
  'Casual Game': 'games',
  'Educational Game': 'games',
  'Action Game': 'games',
  'Strategy Game': 'games',
  'Card Game': 'games',
  'Role-Playing Game': 'games',
  'Word Game': 'games',
  Dice: 'games',
  'Party Game': 'games',
  'Shooter Game': 'games',
  'Sport Game': 'games',
  'Platformer Game': 'games',
  Emulator: 'games',
  'Visual Novel': 'games',
  // أمن وخصوصية
  Security: 'security',
  'Password & 2FA': 'security',
  'VPN & Proxy': 'security',
  'File Encryption & Vault': 'security',
  'Text Encryption': 'security',
  'DNS & Hosts': 'security',
  Firewall: 'security',
  // مال وأعمال
  'Finance Manager': 'finance',
  'Market & Price': 'finance',
  Wallet: 'finance',
  'Pass Wallet': 'finance',
};

/* تصنيفات المتجر (تُنشأ تلقائياً إن لم تكن موجودة) */
const STORE_CATEGORIES = [
  { slug: 'tools', name_ar: 'أدوات', name_en: 'Tools', icon: '🧰' },
  { slug: 'communication', name_ar: 'تواصل', name_en: 'Communication', icon: '💬' },
  { slug: 'media', name_ar: 'وسائط', name_en: 'Media', icon: '🎬' },
  { slug: 'education', name_ar: 'تعليم', name_en: 'Education', icon: '📚' },
  { slug: 'productivity', name_ar: 'إنتاجية', name_en: 'Productivity', icon: '⚡' },
  { slug: 'games', name_ar: 'ألعاب', name_en: 'Games', icon: '🎮' },
  { slug: 'security', name_ar: 'أمان وخصوصية', name_en: 'Security', icon: '🔒' },
  { slug: 'finance', name_ar: 'مال وأعمال', name_en: 'Finance', icon: '💰' },
];

const FALLBACK_CATEGORY = 'tools';

/* =========================================================
   3. أدوات مساعدة
   ========================================================= */

/** يحوّل نص HTML إلى نص عادي (أوصاف F-Droid تحتوي وسموماً) */
function htmlToText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|li|h[1-6]|tr)\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, d) => {
      const code = Number(d);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** يختار نصاً من كائن ترجمة حسب قائمة لغات مرتبة */
function pickLocalized(obj, locales) {
  if (!obj || typeof obj !== 'object') return '';
  for (const loc of locales) {
    const value = obj[loc];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/** أول قيمة نصية موجودة (بغض النظر عن اللغة) */
function anyLocalized(obj) {
  if (!obj || typeof obj !== 'object') return '';
  for (const value of Object.values(obj)) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/** يقصّ النص مع الحفاظ على حدود الكلمات */
function clip(text, max) {
  const s = String(text || '').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd() + '…';
}

/** يحوّل طابعاً زمنياً (مللي ثانية) إلى صيغة SQLite */
function toSqlDate(ms) {
  if (!ms) return null;
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/** يبني رابطاً مطلقاً داخل مستودع F-Droid */
const repoUrl = (name) => (name ? `${REPO_BASE}${String(name).startsWith('/') ? '' : '/'}${name}` : '');

/** ترتيب ثابت (hash) لتوزيع اختيار Apps بشكل متوازن */
function stableHash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0);
}

/* =========================================================
   4. جلب الفهرس (بثّ تدفقي)
   ========================================================= */
function fetchIndexStream(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          'user-agent': 'Matjar-FDroid-Importer/1.0 (+https://f-droid.org)',
          accept: 'application/json',
          'accept-encoding': 'identity',
        },
        timeout: TIMEOUT_MS,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirects >= 5) return reject(new Error('عدد التحويلات redirections تجاوز الحد'));
          const next = new URL(res.headers.location, url).toString();
          return resolve(fetchIndexStream(next, redirects + 1));
        }
        if (status !== 200) {
          res.resume();
          return reject(new Error(`تعذّر جلب الفهرس: HTTP ${status}`));
        }
        resolve(res);
      }
    );
    req.on('timeout', () => req.destroy(new Error('انتهت مهلة جلب الفهرس')));
    req.on('error', reject);
  });
}

/* =========================================================
   5. تهيئة المتجر (تصنيفات + حساب الناشر)
   ========================================================= */
function ensureCategories() {
  const insert = db.prepare(
    'INSERT INTO categories (slug, name_ar, name_en, icon, sort) VALUES (?,?,?,?,?) ' +
      'ON CONFLICT(slug) DO UPDATE SET name_ar=excluded.name_ar, name_en=excluded.name_en, icon=excluded.icon'
  );
  const tx = db.transaction(() => {
    STORE_CATEGORIES.forEach((c, i) => insert.run(c.slug, c.name_ar, c.name_en, c.icon, i));
  });
  tx();
  const rows = db.prepare('SELECT id, slug FROM categories').all();
  const map = {};
  for (const r of rows) map[r.slug] = r.id;
  return map;
}

/** حساب الناشر الذي تُنسب إليه التطبيقات المستوردة (غير قابل لتسجيل الدخول) */
function ensurePublisher() {
  const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(PUBLISHER_EMAIL);
  if (existing) return existing;
  const crypto = require('crypto');
  const password = crypto.randomBytes(32).toString('hex');
  const info = db
    .prepare(
      `INSERT INTO users (email, password_hash, name, role, publisher_status, bio)
       VALUES (?,?,?,?,?,?)`
    )
    .run(PUBLISHER_EMAIL, password, 'F-Droid', 'publisher', 'approved', 'تطبيقات من مستودع F-Droid الرسمي');
  return db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
}

/* =========================================================
   6. تطبيع سجلات الفهرس إلى سجلات المتجر
   ========================================================= */
function normalizeVersion(v) {
  if (!v) return null;
  const file = v.file || {};
  const manifest = v.manifest || {};
  const sdk = manifest.usesSdk || {};
  const apkName = file.name || '';
  if (!apkName) return null;
  const versionCode = Number(manifest.versionCode || 0);
  return {
    version: String(manifest.versionName || '').trim() || String(versionCode),
    versionCode: Number.isFinite(versionCode) ? versionCode : 0,
    apkUrl: repoUrl(apkName),
    size: Number(file.size || 0),
    /* النسخة الشاملة (بدون لاحقة معرّف البنية) تُفضَّل على نسخ المعماريات */
    universal: isUniversalApk(apkName, versionCode),
    sha256: String(file.sha256 || '').trim(),
    minSdk: sdk.minSdkVersion ? String(sdk.minSdkVersion) : '',
    targetSdk: sdk.targetSdkVersion ? String(sdk.targetSdkVersion) : '',
    added: toSqlDate(v.added),
    whatsNew: pickLocalized(v.whatsNew, ['ar', 'en-US', 'en-GB']) || anyLocalized(v.whatsNew),
    channels: Array.isArray(v.releaseChannels) ? v.releaseChannels : [],
  };
}

/** هل ملف APK هو النسخة الشاملة (وليس نسخة معمارية)؟ */
function isUniversalApk(apkName, versionCode) {
  const m = String(apkName || '').match(/_(\d+)\.apk$/);
  return !!(m && Number(m[1]) === Number(versionCode));
}

/** هل هذه النسخة من قناة تجريبية/تطويرية؟ */
function isUnstable(version) {
  return (version.channels || []).some((c) => /beta|dev/i.test(String(c)));
}

/**
 * يحوّل مدخلاً واحداً من فهرس F-Droid إلى سجل جاهز للتخزين.
 * @param {string} packageName
 * @param {object} entry { metadata, versions }
 */
function normalizePackage(packageName, entry) {
  const metadata = (entry && entry.metadata) || {};
  const allVersions = Object.values((entry && entry.versions) || {})
    .map(normalizeVersion)
    .filter(Boolean)
    .filter((v) => v.apkUrl)
    .sort((a, b) => {
      if (b.versionCode !== a.versionCode) return b.versionCode - a.versionCode;
      if (a.universal !== b.universal) return a.universal ? -1 : 1;
      return b.size - a.size;
    });

  /* نسخة واحدة لكل رقم إصدار (F-Droid ينشر عدة بنى للنسخة نفسها) */
  const versions = [];
  const seenCodes = new Set();
  for (const v of allVersions) {
    if (seenCodes.has(v.versionCode)) continue;
    seenCodes.add(v.versionCode);
    versions.push(v);
  }

  if (!versions.length) return null;

  /* نختار أحدث نسخة مستقرة، ونأخذ معها إصدارات أقدم لملء سجل الإصدارات */
  const stable = versions.filter((v) => !isUnstable(v));
  const pool = stable.length ? stable : versions;
  const chosen = pool.slice(0, MAX_VERSIONS_PER_APP);

  const nameEn = pickLocalized(metadata.name, ['en-US', 'en-GB']) || anyLocalized(metadata.name);
  const nameAr = pickLocalized(metadata.name, ['ar']) || nameEn;
  const summaryEn = pickLocalized(metadata.summary, ['en-US', 'en-GB']) || anyLocalized(metadata.summary);
  const summaryAr = pickLocalized(metadata.summary, ['ar']) || summaryEn;
  const descEn = pickLocalized(metadata.description, ['en-US', 'en-GB']) || anyLocalized(metadata.description);
  const descAr = pickLocalized(metadata.description, ['ar']) || descEn;

  if (!nameEn) return null;

  /* الأيقونة: نفضّل en-US ثم أي لغة متاحة */
  const iconObj = metadata.icon || {};
  const iconName =
    (iconObj['en-US'] && iconObj['en-US'].name) ||
    (iconObj.ar && iconObj.ar.name) ||
    (Object.values(iconObj)[0] && Object.values(iconObj)[0].name) ||
    '';

  /* اللقطات: حتى 4 لقطات */
  const shotObj = (metadata.screenshots && metadata.screenshots.phone) || {};
  const shots = (shotObj['en-US'] || shotObj.ar || Object.values(shotObj)[0] || [])
    .slice(0, 4)
    .map((s) => repoUrl(s.name))
    .filter(Boolean);

  const sourceCategories = Array.isArray(metadata.categories) ? metadata.categories : [];
  const primary = sourceCategories[0];
  const categorySlug = CATEGORY_MAP[primary] || FALLBACK_CATEGORY;

  return {
    packageName,
    titleAr: clip(nameAr, 120),
    titleEn: clip(nameEn, 120),
    summaryAr: clip(htmlToText(summaryAr), 400),
    summaryEn: clip(htmlToText(summaryEn), 400),
    descriptionAr: clip(htmlToText(descAr), 12000),
    descriptionEn: clip(htmlToText(descEn), 12000),
    categorySlug,
    sourceCategories,
    icon: repoUrl(iconName),
    screenshots: shots,
    website: metadata.webSite || metadata.authorWebSite || '',
    license: metadata.license || '',
    author: metadata.authorName || '',
    added: toSqlDate(metadata.added),
    lastUpdated: toSqlDate(metadata.lastUpdated),
    versions: chosen,
  };
}

/* =========================================================
   7. الاختيار المتوازن بين التصنيفات
   ========================================================= */
/**
 * يختار التطبيقات من المرشحين بتوزيع متنوّع يغطي كل التصنيفات.
 *
 * القاعدة:
 *  - حصّة كل تصنيف **تناسبية** مع حجمه (فيأخذ التصنيفات الكبيرة نصيباً أكبر
 *   Include) مع **حدّ أدنى** لكل تصنيف (فلا يُهمَل أي تصنيف مهما كان صغيراً).
 *  - داخل التصنيف: الأصداب الأطول أولاً — عدد الإصدارات المنشورة في مستودع
 *    F-Droid مؤشر على أن التطبيق شهيرة ومستمرّ التطوير، ثم الأحدث تحديثاً.
 *
 * النتيجة: تغطية لكل التصنيفات الـ116 مع إبقاء التطبيقات المشهورة داخل
 * المجموعة المختارة.
 *
 * @param {Array<{packageName:string, category:string, updated:string, versions:number}>} candidates
 * @param {number} limit
 * @returns {Set<string>} أسماء الحزم المختارة
 */
function selectBalanced(candidates, limit) {
  const all = candidates.map((c) => c.packageName);
  if (!limit || limit <= 0 || candidates.length <= limit) return new Set(all);

  /* تجميع المرشحين حسب التصنيف */
  const buckets = new Map();
  for (const rec of candidates) {
    if (!buckets.has(rec.category)) buckets.set(rec.category, []);
    buckets.get(rec.category).push(rec);
  }

  /* الحصص: حد أدنى 8، وإلا فتناسبية مع حجم التصنيف */
  const quota = new Map();
  const totalCandidates = candidates.length;
  for (const [key, list] of buckets) {
    const proportional = Math.floor((limit * list.length) / totalCandidates);
    quota.set(key, Math.min(list.length, Math.max(MIN_PER_CATEGORY, proportional)));
  }

  /* توزيع الباقي على التصنيفات التي ما زالت تملك تطبيقات */
  let assigned = 0;
  for (const v of quota.values()) assigned += v;

  if (assigned > limit) {
    /* الحد الأدنى رفع المجموع فوق الحد — نtrim من أكبر الحصص */
    let excess = assigned - limit;
    const biggest = [...buckets.keys()].sort((a, b) => quota.get(b) - quota.get(a));
    while (excess > 0) {
      let trimmed = false;
      for (const key of biggest) {
        if (excess <= 0) break;
        if (quota.get(key) > MIN_PER_CATEGORY) {
          quota.set(key, quota.get(key) - 1);
          excess -= 1;
          trimmed = true;
        }
      }
      if (!trimmed) break;
    }
    assigned = limit;
  }

  const order = [...buckets.keys()].sort((a, b) => quota.get(b) - quota.get(a));
  let guard = 0;
  while (assigned < limit && guard++ < limit * 4) {
    let progressed = false;
    for (const key of order) {
      if (assigned >= limit) break;
      if (quota.get(key) < buckets.get(key).length) {
        quota.set(key, quota.get(key) + 1);
        assigned += 1;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  /* داخل التصنيف: الأصداب الأطول (شهرة) ثم الأحدث تحديثاً */
  for (const list of buckets.values()) {
    list.sort((a, b) => {
      if ((b.versions || 0) !== (a.versions || 0)) return (b.versions || 0) - (a.versions || 0);
      const t = String(b.updated || '').localeCompare(String(a.updated || ''));
      if (t !== 0) return t;
      return stableHash(a.packageName) - stableHash(b.packageName);
    });
  }

  const out = new Set();
  for (const [key, list] of buckets) {
    for (const rec of list.slice(0, quota.get(key))) out.add(rec.packageName);
  }
  return out;
}

/* =========================================================
   8. الحفظ في قاعدة البيانات
   ========================================================= */

/** يحفظ دفعةً من السجلات داخل معاملة واحدة */
function makeSaver(categoryIds, publisherId) {
  const upsertApp = db.prepare(`
    INSERT INTO apps (package_name, title_ar, title_en, summary_ar, summary_en, description_ar, description_en,
                      category_id, publisher_id, icon, screenshots, website, privacy_policy, license,
                      status, featured, downloads, rating_sum, rating_count, source, source_categories,
                      created_at, updated_at)
    VALUES (@package_name, @title_ar, @title_en, @summary_ar, @summary_en, @description_ar, @description_en,
            @category_id, @publisher_id, @icon, @screenshots, @website, @privacy_policy, @license,
            @status, @featured, @downloads, @rating_sum, @rating_count, @source, @source_categories,
            @created_at, @updated_at)
    ON CONFLICT(package_name) DO UPDATE SET
      title_ar = excluded.title_ar, title_en = excluded.title_en,
      summary_ar = excluded.summary_ar, summary_en = excluded.summary_en,
      description_ar = excluded.description_ar, description_en = excluded.description_en,
      category_id = excluded.category_id, icon = excluded.icon, screenshots = excluded.screenshots,
      website = excluded.website, license = excluded.license, source = excluded.source,
      source_categories = excluded.source_categories, updated_at = excluded.updated_at
  `);

  const findAppId = db.prepare('SELECT id FROM apps WHERE package_name = ?');
  const deleteVersions = db.prepare('DELETE FROM app_versions WHERE app_id = ?');
  const insertVersion = db.prepare(`
    INSERT INTO app_versions (app_id, version, version_code, apk_file, apk_size, sha256,
                              changelog_ar, changelog_en, min_android, status, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
  `);

  let saved = 0;
  let versions = 0;
  let pending = [];

  const saveBatch = db.transaction((batch) => {
    for (const rec of batch) {
      const categoryId = categoryIds[rec.categorySlug] || categoryIds[FALLBACK_CATEGORY];
      upsertApp.run({
        package_name: rec.packageName,
        title_ar: rec.titleAr,
        title_en: rec.titleEn,
        summary_ar: rec.summaryAr,
        summary_en: rec.summaryEn,
        description_ar: rec.descriptionAr,
        description_en: rec.descriptionEn,
        category_id: categoryId,
        publisher_id: publisherId,
        icon: rec.icon,
        screenshots: JSON.stringify(rec.screenshots),
        website: rec.website,
        privacy_policy: '',
        license: rec.license,
        status: 'live',
        featured: 0,
        downloads: 0,
        rating_sum: 0,
        rating_count: 0,
        source: 'fdroid',
        source_categories: rec.sourceCategories.join(', '),
        created_at: rec.added || new Date().toISOString().slice(0, 19).replace('T', ' '),
        updated_at: rec.lastUpdated || new Date().toISOString().slice(0, 19).replace('T', ' '),
      });

      const appId = findAppId.get(rec.packageName).id;
      /* نستبدل سجل الإصدارات الخاص بالتطبيق حتى لا تتكرر عند إعادة التشغيل */
      deleteVersions.run(appId);
      for (const v of rec.versions) {
        insertVersion.run(
          appId,
          v.version,
          v.versionCode,
          v.apkUrl,            /* رابط التحميل المباشر من مستودع F-Droid */
          v.size,
          v.sha256,
          clip(v.whatsNew, 4000),
          clip(v.whatsNew, 4000),
          v.minSdk,
          'live',
          v.added || new Date().toISOString().slice(0, 19).replace('T', ' ')
        );
        versions += 1;
      }
      saved += 1;
    }
  });

  const BATCH = 150;
  return {
    /** يضيف سجلاً إلى الدفعة الجارية */
    add(rec) {
      pending.push(rec);
      if (pending.length >= BATCH) this.flush();
    },
    flush() {
      if (!pending.length) return;
      saveBatch(pending);
      pending = [];
    },
    stats: () => ({ saved, versions }),
  };
}

/* =========================================================
   9. الواجهة العامة
   ========================================================= */

/** هل سبق استيراد F-Droid إلى هذه القاعدة؟ */
function isImported() {
  const row = db.prepare("SELECT COUNT(*) AS n FROM apps WHERE source = 'fdroid'").get();
  return row.n > 0;
}

/** هل الفهرس الحالي أحدث من المستورد؟ (نقارن طابع الفهرس) */
function isUpToDate(indexTimestamp) {
  const last = getSetting('fdroid_index_timestamp');
  if (!last || !indexTimestamp) return false;
  return Number(last) === Number(indexTimestamp);
}

/**
 * ينفّذ الاستيراد الكامل على مرحلتين للحفاظ على الذاكرة منخفضة:
 *   1) مسح خفيف للفهرس (اسم الحزمة + التصنيف + تاريخ التحديث) لاختيار
 *      المرشحين بالتوزيع المتوازن بين التصنيفات.
 *   2) جلب الفهرس مرة ثانية وتحويل المختار فقط إلى سجلات كاملة تُحفظ
 *      تدريجياً داخل قاعدة البيانات (دفعات صغيرة).
 *
 * لا يُحمَّل الفهرس كاملاً في الذاكرة في أي مرحلة.
 *
 * @param {object} [options]
 * @param {number} [options.limit] أقصى عدد تطبيقات
 * @param {boolean} [options.force] تحديث حتى لو كان الفهرس هو نفسه
 * @param {(msg: string) => void} [options.log]
 */
async function runImport(options = {}) {
  const limit = options.limit !== undefined ? Number(options.limit) : LIMIT;
  const force = !!options.force;
  const log = options.log || (() => {});

  const started = Date.now();
  log(`• جلب فهرس F-Droid: ${INDEX_URL}`);

  /* ---------- المرحلة 1: مسح خفيف ---------- */
  const res = await fetchIndexStream(INDEX_URL);
  const indexTimestamp = res.headers['x-repo-index-version'] || '';

  const candidates = [];
  const byCategory = new Map();
  let scanned = 0;

  for await (const entry of streamJsonObject(res, 'packages')) {
    scanned += 1;
    const metadata = (entry.value && entry.value.metadata) || {};
    const categories = Array.isArray(metadata.categories) ? metadata.categories : [];
    const category = categories[0] || FALLBACK_CATEGORY;
    candidates.push({
      packageName: entry.key,
      category,
      updated: toSqlDate(metadata.lastUpdated) || '',
      /* عدد الإصدارات المنشورة في المستودع — مؤشر على شهرة التطبيق */
      versions: entry.value && entry.value.versions ? Object.keys(entry.value.versions).length : 0,
    });
    byCategory.set(category, (byCategory.get(category) || 0) + 1);
    if (scanned % 1000 === 0) log(`  … مسح ${scanned} مدخلاً`);
  }

  log(`• مسح ${scanned} مدخلاً — تصنيفات F-Droid المغطّاة: ${byCategory.size}`);

  const selected = selectBalanced(candidates, limit);
  log(`• تم اختيار ${selected.size} تطبيقاً (الحد: ${limit || 'الكل'})`);

  /* ---------- المرحلة 2: التحويل والحفظ ---------- */
  const categoryIds = ensureCategories();
  const publisher = ensurePublisher();
  const saver = makeSaver(categoryIds, publisher.id);

  const res2 = await fetchIndexStream(INDEX_URL);
  let processed = 0;
  for await (const entry of streamJsonObject(res2, 'packages')) {
    if (!selected.has(entry.key)) continue;
    const rec = normalizePackage(entry.key, entry.value);
    if (!rec) continue;
    saver.add(rec);
    processed += 1;
    if (processed % 500 === 0) log(`  … حُفظ ${processed} تطبيقاً`);
  }
  saver.flush();

  const { saved, versions } = saver.stats();
  log(`• حُفظ ${saved} تطبيقاً و${versions} نسخة في قاعدة البيانات`);

  setSetting('fdroid_imported_at', new Date().toISOString());
  setSetting('fdroid_import_count', String(saved));
  if (indexTimestamp) setSetting('fdroid_index_timestamp', String(indexTimestamp));

  /* نُفرّغ سجل WAL حتى يبقى ملف قاعدة البيانات صغيراً على القرص */
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    /* تجاهل */
  }

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  log(`• اكتمل الاستيراد في ${seconds} ثانية`);

  return { scanned, selected: selected.size, saved, versions, seconds: Number(seconds) };
}

/**
 * يشغّل الاستيراد تلقائياً عند الإقلاع إذا لم تكن البيانات موجودة.
 * لا يعطّل تشغيل الخادم أبداً، ولا يكرّر الاستيراد إذا كان الفهرس محدّثاً.
 */
async function autoImportIfNeeded(log = console.log) {
  try {
    if (String(process.env.FDROID_AUTO_IMPORT || '1') !== '1') {
      log('• الاستيراد التلقائي معطّل (FDROID_AUTO_IMPORT)');
      return null;
    }
    if (isImported() && getSetting('fdroid_imported_at')) {
      log('• بيانات F-Droid موجودة مسبقاً — تخطّي الاستيراد التلقائي');
      return null;
    }
    log('• بدء الاستيراد التلقائي من فهرس F-Droid…');
    const result = await runImport({ log: (m) => log(m) });
    return result;
  } catch (err) {
    log(`! تعذّر الاستيراد التلقائي: ${err.message}`);
    return null;
  }
}

/**
 * يشغّل الاستيراد في عملية مستقلة (child process) في الخلفية.
 *
 * الفائدة: يبقى خادم الويب خفيفاً وسريع الاستجابة أثناء الاستيراد، إذ يعمل
 * الفهرس والحفظ في عملية منفصلة بحدّ ذاكرة مستقل — وهو مهم على استضافة
 * Render المجانية (512MB RAM) حيث لا يُ想让 أن يتضخّم استهلاك الخادم.
 */
function autoImportInBackground(log = console.log) {
  if (String(process.env.FDROID_AUTO_IMPORT || '1') !== '1') {
    log('• الاستيراد التلقائي معطّل (FDROID_AUTO_IMPORT)');
    return Promise.resolve(null);
  }
  if (isImported() && getSetting('fdroid_imported_at')) {
    log('• بيانات F-Droid موجودة مسبقاً — تخطّي الاستيراد التلقائي');
    return Promise.resolve(null);
  }

  const { spawn } = require('child_process');
  const script = require('path').join(__dirname, 'import-fdroid.js');

  log('• بدء الاستيراد التلقائي من فهرس F-Droid (عملية مستقلة)…');

  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--max-old-space-size=192', script], {
      cwd: config.root,
      env: process.env,
      stdio: 'inherit',
    });
    child.on('error', (err) => {
      log(`! تعذّر تشغيل عملية الاستيراد: ${err.message}`);
      resolve(null);
    });
    child.on('exit', (code) => {
      if (code === 0) {
        log('• اكتمل الاستيراد التلقائي ✓');
      } else {
        log(`! الاستيراد التلقائي انتهى برمز ${code}`);
      }
      resolve(null);
    });
  });
}

module.exports = {
  runImport,
  autoImportIfNeeded,
  autoImportInBackground,
  isImported,
  ensureCategories,
  ensurePublisher,
  normalizePackage,
  selectBalanced,
  htmlToText,
  CATEGORY_MAP,
  STORE_CATEGORIES,
  INDEX_URL,
  REPO_BASE,
  LIMIT,
};
