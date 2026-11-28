'use strict';
/**
 * بيانات تجريبية للمتجر: مستخدمون، تصنيفات، تطبيقات، نسخ APK، تقييمات.
 *
 * التشغيل:  npm run seed          (يضيف البيانات إن لم تكن موجودة)
 *           npm run reset         (يمسح البيانات ويعيد البناء)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const config = require('./config');
const { db } = require('./db');
const auth = require('./auth');
const { buildApk } = require('./apk-writer');

const RESET = process.argv.includes('--reset');

/* =========================================================
   1. كاتب ZIP بسيط (لإنشاء ملفات APK تجريبية صالحة)
   ========================================================= */
/* =========================================================
   2. توليد الأيقونات ولقطات الشاشة (SVG)
   ========================================================= */
const PALETTES = [
  ['#2ee6a8', '#0f7d5c'], ['#4f8bff', '#2546a8'], ['#ff8f4f', '#a83c1e'],
  ['#c17dff', '#5b2ea8'], ['#ff6b9d', '#8c2b4d'], ['#ffd043', '#a87a00'],
  ['#3ad5e0', '#12707a'], ['#8f9bff', '#3b47a8'], ['#ff9f43', '#a85510'],
  ['#5ce08a', '#1f7a3d'], ['#e0a3ff', '#7b3aa8'], ['#4be0a0', '#14795a'],
];

function appIconSvg(letter, color1, color2, seed) {
  const gid = `g${seed}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${color1}"/><stop offset="1" stop-color="${color2}"/>
  </linearGradient></defs>
  <rect width="128" height="128" rx="28" fill="url(#${gid})"/>
  <circle cx="96" cy="30" r="34" fill="#ffffff" opacity="0.13"/>
  <text x="64" y="64" font-family="Cairo, Inter, sans-serif" font-size="58" font-weight="700"
        fill="#ffffff" text-anchor="middle" dominant-baseline="central">${letter}</text>
</svg>`;
}

function shotSvg(label, color1, color2, seed) {
  const gid = `s${seed}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 760" width="360" height="760">
  <defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${color1}"/><stop offset="1" stop-color="${color2}"/>
  </linearGradient></defs>
  <rect width="360" height="760" rx="22" fill="#11182c"/>
  <rect x="14" y="14" width="332" height="732" rx="16" fill="url(#${gid})" opacity="0.18"/>
  <rect x="132" y="26" width="96" height="10" rx="5" fill="#ffffff" opacity="0.25"/>
  <rect x="34" y="70" width="292" height="150" rx="16" fill="#ffffff" opacity="0.14"/>
  <rect x="34" y="240" width="138" height="112" rx="14" fill="#ffffff" opacity="0.12"/>
  <rect x="188" y="240" width="138" height="112" rx="14" fill="#ffffff" opacity="0.12"/>
  <rect x="34" y="372" width="292" height="120" rx="14" fill="#ffffff" opacity="0.10"/>
  <rect x="34" y="512" width="292" height="96" rx="14" fill="#ffffff" opacity="0.10"/>
  <text x="180" y="676" font-family="Cairo, Inter, sans-serif" font-size="26" font-weight="700"
        fill="#ffffff" opacity="0.75" text-anchor="middle">${label}</text>
</svg>`;
}

/* =========================================================
   3. البيانات
   ========================================================= */
const CATEGORIES = [
  { slug: 'tools', name_ar: 'أدوات', name_en: 'Tools', icon: '🧰' },
  { slug: 'communication', name_ar: 'تواصل', name_en: 'Communication', icon: '💬' },
  { slug: 'media', name_ar: 'وسائط', name_en: 'Media', icon: '🎬' },
  { slug: 'education', name_ar: 'تعليم', name_en: 'Education', icon: '📚' },
  { slug: 'productivity', name_ar: 'إنتاجية', name_en: 'Productivity', icon: '⚡' },
  { slug: 'games', name_ar: 'ألعاب', name_en: 'Games', icon: '🎮' },
  { slug: 'security', name_ar: 'أمان وخصوصية', name_en: 'Security', icon: '🔒' },
  { slug: 'finance', name_ar: 'مال وأعمال', name_en: 'Finance', icon: '💰' },
];

const PUBLISHERS = [
  { email: 'publisher@matjar.local', password: 'pub12345', name: 'مطوّرو الوادي', name_en: 'Valley Labs', status: 'approved' },
  { email: 'studio@matjar.local', password: 'pub12345', name: 'استوديو نُهى', name_en: 'Nuha Studio', status: 'approved' },
  { email: 'newpub@matjar.local', password: 'pub12345', name: 'ناشر جديد', name_en: 'New Publisher', status: 'pending' },
];

const USERS = [
  { email: 'admin@matjar.local', password: 'admin12345', name: 'مدير المتجر', role: 'admin', status: 'approved' },
  { email: 'user@matjar.local', password: 'user12345', name: 'زائر تجريبي', role: 'user', status: 'none' },
];
void USERS; // مُستخدَم أدناه مباشرة

const APPS = [
  {
    pkg: 'com.mirqa.notes', ar: 'مِرقى', en: 'Mirqa', cat: 'tools', pub: 0, featured: 1, downloads: 18420, rating: [46, 12],
    sum_ar: 'دفتر ملاحظات سريع وبسيط مع مزامنة محلية.',
    sum_en: 'A fast, minimal notes app with local sync.',
    desc_ar: 'مِرقى تطبيق تدوين ملاحظات يركّز على السرعة:\n• تحرير فوري بدون انتظار\n• تصنيف بالوسوم والألوان\n• بحث فوري في كل الملاحظات\n• تصدير إلى نص أو PDF\n\nيعمل بدون إنترنت ويحفظ كل شيء على جهازك.',
    desc_en: 'Mirqa is a note-taking app focused on speed:\n• Instant editing, no loading spinners\n• Tag and colour organization\n• Instant search across all notes\n• Export to text or PDF\n\nWorks fully offline.',
  },
  {
    pkg: 'com.rafiq.im', ar: 'رِفيق', en: 'Rafiq', cat: 'communication', pub: 0, featured: 1, downloads: 42110, rating: [58, 21],
    sum_ar: 'محادثات خفيفة وسريعة مع مستخدمين قريبين منك.',
    sum_en: 'Fast, lightweight messaging with nearby people.',
    desc_ar: 'رِفيق تطبيق مراسلة خفيف:\n• محادثات فردية ومجموعاتية\n• رسائل صوتية قصيرة\n• إشعار فوري\n• وضع خصوصية يخفي الموقع\n\nمصمم للشبكات الضعيفة.',
    desc_en: 'Rafiq is a lightweight messenger:\n• Direct and group chats\n• Short voice notes\n• Instant notifications\n• Privacy mode that hides your location\n\nBuilt for weak networks.',
  },
  {
    pkg: 'com.mushagil.player', ar: 'مشغّل', en: 'Mushagil', cat: 'media', pub: 1, featured: 0, downloads: 12760, rating: [39, 9],
    sum_ar: 'مشغّل فيديو وصوت خفيف لكل الصيغ.',
    sum_en: 'A lightweight video and audio player for all formats.',
    desc_ar: 'مشغّل يدعم MP4 و MKV و MP3 وغيرها:\n• تشغيل مستمر في الخلفية\n• تسريع و تسريع عكسي\n• قائمة تشغيل ذكية\n• وضع ملء الشاشة بملمس واحد',
    desc_en: 'The player supports MP4, MKV, MP3 and more:\n• Background playback\n• Speed up / slow down\n• Smart playlists\n• One-tap fullscreen',
  },
  {
    pkg: 'com.muqaddim.prayer', ar: 'مُقدّم', en: 'Muqaddim', cat: 'tools', pub: 1, featured: 1, downloads: 30500, rating: [52, 14],
    sum_ar: 'مواقيت الصلاة والأذان مع إشعار دقيق.',
    sum_en: 'Prayer times and athan with precise notifications.',
    desc_ar: 'مُقدّم يحسب مواقيت الصلاة حسب موقعك:\n• أذان في الوقت الصحيح\n• تنبيه قبل الصلاة بخمس دقائق\n• تقويم إسلامي\n• أوقات التقوى والظهر',
    desc_en: 'Muqaddim calculates prayer times for your location:\n• Accurate athan alerts\n• Five-minute pre-prayer reminder\n• Hijri calendar\n• Qiyam and Dhuhr timings',
  },
  {
    pkg: 'com.lughati.dict', ar: 'لُغتي', en: 'Lughati', cat: 'education', pub: 0, featured: 0, downloads: 8930, rating: [33, 6],
    sum_ar: 'قاموس عربي–إنجليزي يعمل بدون إنترنت.',
    sum_en: 'An offline Arabic–English dictionary.',
    desc_ar: 'لُغتي قاموس مختصر يعمل بالكامل بدون إنترنت:\n• أكثر من 60 ألف كلمة\n• النطق الصوتي\n• محفوظات الكلمات\n• وضع الاختبار',
    desc_en: 'Lughati is a compact offline dictionary:\n• 60,000+ entries\n• Audio pronunciation\n• Word lists\n• Quiz mode',
  },
  {
    pkg: 'com.mirsad.weather', ar: 'مِرصاد', en: 'Mirsad', cat: 'tools', pub: 0, featured: 0, downloads: 15670, rating: [44, 11],
    sum_ar: 'توقعات جو دقيقة لكل مدينتك.',
    sum_en: 'Accurate weather forecasts for your city.',
    desc_ar: 'مِرصاد يعرض الطقس بتفاصيل:\n• ساعة بساعة\n• خريطة أمطار متحركة\n• تنبيهات عاصفة\n• مؤشر الأشعة فوق البنفسجية',
    desc_en: 'Mirsad shows detailed weather:\n• Hourly forecast\n• Animated rain map\n• Storm alerts\n• UV index',
  },
  {
    pkg: 'com.hassab.calc', ar: 'حَسّاب', en: 'Hassab', cat: 'finance', pub: 1, featured: 0, downloads: 9840, rating: [31, 7],
    sum_ar: 'حاسبة مالية وتقارير مصاريف.',
    sum_en: 'Financial calculator and expense reports.',
    desc_ar: 'حَسّاب يساعدك على:\n• تقسيم الفاتورة بين الأصدقاء\n• حساب الأقساط\n• متابعة المصاريف الشهرية\n• تحويل بين العملات',
    desc_en: 'Hassab helps you:\n• Split bills with friends\n• Calculate instalments\n• Track monthly expenses\n• Convert between currencies',
  },
  {
    pkg: 'com.salam.vpn', ar: 'سِلام', en: 'Salam', cat: 'security', pub: 1, featured: 1, downloads: 52300, rating: [61, 18],
    sum_ar: 'شبكة خاصة افتراضية سريعة بدون تسجيل.',
    sum_en: 'Fast VPN with no sign-up required.',
    desc_ar: 'سِلام يوفر اتصالاً مشفّراً:\n• خوادم في مناطق متعددة\n• بدون تسجيل حساب\n• حماية DNS\n• وضع Tunnel للتطبيقات',
    desc_en: 'Salam provides an encrypted connection:\n• Servers in multiple regions\n• No account needed\n• DNS protection\n• Per-app tunnel mode',
  },
  {
    pkg: 'com.luba.puzzle', ar: 'لُعبة', en: "Lu'ba", cat: 'games', pub: 0, featured: 0, downloads: 21250, rating: [49, 13],
    sum_ar: 'ألغاز منطقية مع تحدّيات يومية.',
    sum_en: 'Logic puzzles with daily challenges.',
    desc_ar: 'لُعبة مجموعة ألغاز متدرجة:\n• تحدٍّ يومي\n• 300+ لغز\n• لوحة متصدّرين محلية\n• وضع بدون إنترنت',
    desc_en: "Lu'ba is a set of graded puzzles:\n• Daily challenge\n• 300+ puzzles\n• Local leaderboard\n• Offline mode",
  },
  {
    pkg: 'com.munazem.files', ar: 'مُنظّم', en: 'Munazem', cat: 'productivity', pub: 0, featured: 0, downloads: 11340, rating: [36, 8],
    sum_ar: 'مدير ملفات سريع بمعاينة كاملة.',
    sum_en: 'A fast file manager with full preview.',
    desc_ar: 'مُنظّم لتنظيم ملفاتك:\n• تصفح بالشبكة أو القائمة\n• معاينة المستندات والفيديو\n• نسخ ونقل جماعي\n• تخزين سحابي',
    desc_en: 'Munazem organizes your files:\n• Grid or list browsing\n• Document and video preview\n• Batch copy and move\n• Cloud storage',
  },
  {
    pkg: 'com.rafd.reader', ar: 'رَفد', en: 'Rafd', cat: 'education', pub: 1, featured: 0, downloads: 7620, rating: [28, 5],
    sum_ar: 'قارئ كتب إلكترونية بخط قابل للتعديل.',
    sum_en: 'E-book reader with adjustable typography.',
    desc_ar: 'رَفد يقرأ ملفات EPUB و PDF:\n• خطوط قابلة للتعديل ووضع ليلي\n• علامات مرجعية\n• مزامنة مواضع القراءة\n• دعم كامل للاتجاه من اليمين لليسار',
    desc_en: 'Rafd reads EPUB and PDF files:\n• Adjustable fonts and night mode\n• Bookmarks\n• Reading position sync\n• Full RTL support',
  },
  {
    pkg: 'com.mizan.quran', ar: 'مِيزان', en: 'Mizan', cat: 'education', pub: 1, featured: 1, downloads: 41200, rating: [67, 16],
    sum_ar: 'قرآن الكريم مع تفسير وفَضل قراءة.',
    sum_en: 'The Holy Quran with tafsir and daily reading.',
    desc_ar: 'مِيزان مصحف إلكتروني:\n• تفسير الميسر\n• فضل قراءة يومية\n• بحث في الكلمات\n• وضع ليلي مريح',
    desc_en: 'Mizan is a digital mushaf:\n• Simplified tafsir\n• Daily reading streaks\n• Word search\n• Comfortable night mode',
  },
  {
    pkg: 'com.arqam.compass', ar: 'أَرْقام', en: 'Arqam', cat: 'tools', pub: 0, featured: 0, downloads: 0, rating: [0, 0],
    status: 'pending',
    sum_ar: 'بوصلة وأدوات ملاحة للمتنزّهين.',
    sum_en: 'Compass and navigation tools for hikers.',
    desc_ar: 'أَرْقام تطبيق بوصلة مع:\n• قياس الاتجاه والدقة\n• ارتفاع الأرض\n• تتبع المسار\n• بدون إعلانات',
    desc_en: 'Arqam is a compass app with:\n• Bearing and accuracy readout\n• Altitude\n• Track recording\n• No ads',
  },
];

const REVIEW_TEXTS = [
  ['يعمل ممتاز بدون إنترنت', 'التطبيق خفيف وسريع، ما يستهلك بطارية.'],
  ['جيد جداً', 'أحببته، بس يتمنى إضافة وضع مظلم أكثر تحسين.'],
  ['تحديث مطلوب', 'يعمل لكن يطلب صلاحيات كثيرة، تأكد من المصدر قبل التحميل.'],
  ['ممتاز', 'أفضل من التطبيقات المشابهة، شكراً للمطوّر.'],
  ['جيد', 'النسخة الجديدة أسرع بكثير من السابقة.'],
];

/* =========================================================
   4. التنفيذ
   ========================================================= */
function wipe() {
  db.exec(`
    DELETE FROM download_events;
    DELETE FROM favorites;
    DELETE FROM reviews;
    DELETE FROM app_versions;
    DELETE FROM apps;
    DELETE FROM categories;
    DELETE FROM users;
    DELETE FROM sqlite_sequence;
  `);
  for (const dir of [config.apkDir, config.iconDir, config.shotDir]) {
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir)) {
        fs.unlinkSync(path.join(dir, f));
      }
    }
  }
}

function run() {
  if (RESET) {
    console.log('• مسح البيانات القديمة…');
    wipe();
  }

  const existing = db.prepare('SELECT COUNT(*) AS n FROM apps').get().n;
  if (existing > 0 && !RESET) {
    console.log('ℹ توجد بيانات مسبقاً. استخدم:  npm run reset');
    return;
  }

  /* التصنيفات */
  const insertCat = db.prepare('INSERT INTO categories (slug, name_ar, name_en, icon, sort) VALUES (?,?,?,?,?)');
  CATEGORIES.forEach((c, i) => insertCat.run(c.slug, c.name_ar, c.name_en, c.icon, i));
  const catIds = {};
  for (const c of db.prepare('SELECT id, slug FROM categories').all()) catIds[c.slug] = c.id;

  /* المستخدمون */
  const admin = auth.createUser({
    email: 'admin@matjar.local',
    password: 'admin12345',
    name: 'مدير المتجر',
    role: 'admin',
    publisherStatus: 'approved',
  });
  const demo = auth.createUser({
    email: 'user@matjar.local',
    password: 'user12345',
    name: 'زائر تجريبي',
    role: 'user',
    publisherStatus: 'none',
  });
  const publishers = PUBLISHERS.map((p) =>
    auth.createUser({
      email: p.email,
      password: p.password,
      name: p.name,
      role: 'user',
      publisherStatus: p.status,
    })
  );
  publishers[0].name_en = 'Valley Labs';

  /* التطبيقات */
  const insertApp = db.prepare(`
    INSERT INTO apps (package_name, title_ar, title_en, summary_ar, summary_en, description_ar, description_en,
                      category_id, publisher_id, icon, screenshots, website, privacy_policy, license,
                      status, featured, downloads, rating_sum, rating_count, created_at, updated_at)
    VALUES (@package_name, @title_ar, @title_en, @summary_ar, @summary_en, @description_ar, @description_en,
            @category_id, @publisher_id, @icon, @screenshots, @website, @privacy_policy, @license,
            @status, @featured, @downloads, @rating_sum, @rating_count, @created_at, @updated_at)
  `);
  const insertVersion = db.prepare(`
    INSERT INTO app_versions (app_id, version, version_code, apk_file, apk_size, sha256,
                              changelog_ar, changelog_en, min_android, status, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
  `);

  const daysAgo = (n) => {
    const d = new Date(Date.now() - n * 86400000);
    return d.toISOString().slice(0, 19).replace('T', ' ');
  };

  APPS.forEach((app, idx) => {
    const palette = PALETTES[idx % PALETTES.length];
    const letter = app.ar.charAt(0);
    const iconName = `seed-${app.pkg}.svg`;
    fs.writeFileSync(path.join(config.iconDir, iconName), appIconSvg(letter, palette[0], palette[1], idx));

    const shots = [];
    for (let s = 0; s < 3; s++) {
      const shotName = `seed-${app.pkg}-${s}.svg`;
      fs.writeFileSync(path.join(config.shotDir, shotName), shotSvg(app.en, palette[0], palette[1], `${idx}${s}`));
      shots.push(`/uploads/screenshots/${shotName}`);
    }

    const createdAt = daysAgo(120 - idx * 7);
    const info = insertApp.run({
      package_name: app.pkg,
      title_ar: app.ar,
      title_en: app.en,
      summary_ar: app.sum_ar,
      summary_en: app.sum_en,
      description_ar: app.desc_ar,
      description_en: app.desc_en,
      category_id: catIds[app.cat],
      publisher_id: publishers[app.pub].id,
      icon: `/uploads/icons/${iconName}`,
      screenshots: JSON.stringify(shots),
      website: 'https://example.com',
      privacy_policy: 'https://example.com/privacy',
      license: 'free',
      status: app.status || 'live',
      featured: app.featured,
      downloads: app.downloads,
      rating_sum: app.rating[0],
      rating_count: app.rating[1],
      created_at: createdAt,
      updated_at: daysAgo(3 + idx),
    });
    const appId = info.lastInsertRowid;

    /* نسختان: الحالية وأقدم */
    const versions = [
      { version: '2.1.0', code: 21, days: 3 + idx },
      { version: '2.0.0', code: 20, days: 30 + idx },
      { version: '1.0.0', code: 10, days: 100 + idx },
    ];
    versions.forEach((v, vi) => {
      const apk = buildApk({
        packageName: app.pkg,
        version: v.version,
        versionCode: v.code,
        label: app.ar,
      });
      const fileName = `${app.pkg}-${v.version}.apk`;
      fs.writeFileSync(path.join(config.apkDir, fileName), apk);
      const sha = require('crypto').createHash('sha256').update(apk).digest('hex');
      insertVersion.run(
        appId,
        v.version,
        v.code,
        fileName,
        apk.length,
        sha,
        vi === 0 ? 'تحسينات في الأداء وإصلاح بعض الأخطاء.' : 'إصدار أول من التطبيق.',
        vi === 0 ? 'Performance improvements and bug fixes.' : 'Initial release.',
        '6.0',
        app.status === 'pending' ? 'pending' : 'live',
        daysAgo(v.days)
      );
    });
  });

  /* التقييمات */
  const insertReview = db.prepare(
    'INSERT INTO reviews (app_id, user_id, rating, title, body, created_at) VALUES (?,?,?,?,?,?)'
  );
  const reviewers = [demo, publishers[0], publishers[1], publishers[2]];
  APPS.forEach((app, idx) => {
    const appRow = db.prepare('SELECT id FROM apps WHERE package_name = ?').get(app.pkg);
    const count = 2 + (idx % 3);
    for (let i = 0; i < count; i++) {
      const text = REVIEW_TEXTS[(idx + i) % REVIEW_TEXTS.length];
      const rating = 3 + ((idx + i) % 3);
      insertReview.run(appRow.id, reviewers[i % reviewers.length].id, rating, text[0], text[1], daysAgo(i * 4 + 1));
    }
  });

  /* المفضلة */
  db.prepare('INSERT OR IGNORE INTO favorites (user_id, app_id) VALUES (?, ?)').run(
    demo.id,
    db.prepare("SELECT id FROM apps WHERE package_name = 'com.mirqa.notes'").get().id
  );

  /* إحصاءات تحميل وهمية للرسوم البيانية */
  const insertEvent = db.prepare('INSERT INTO download_events (app_id, user_id, source, created_at) VALUES (?,?,?,?)');
  APPS.forEach((app, idx) => {
    const appRow = db.prepare('SELECT id FROM apps WHERE package_name = ?').get(app.pkg);
    for (let d = 13; d >= 0; d--) {
      const n = 3 + ((idx * 7 + d * 3) % 11);
      for (let k = 0; k < n; k++) {
        insertEvent.run(appRow.id, null, 'web', daysAgo(d));
      }
    }
  });

  console.log('\n✅ تم إنشاء البيانات التجريبية\n');
  console.log('   الحسابات:');
  console.log('   • مدير المتجر   admin@matjar.local   / admin12345');
  console.log('   • ناشر           publisher@matjar.local / pub12345');
  console.log('   • ناشر (ثانٍ)   studio@matjar.local   / pub12345');
  console.log('   • زائر           user@matjar.local    / user12345');
  console.log('\n   الطلبات المعلقة: newpub@matjar.local (طلب ناشر)، تطبيق تجريبي للمراجعة\n');
}

run();
