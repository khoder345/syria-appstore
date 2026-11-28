'use strict';
/**
 * متجر — سيرفر Express
 * بديل مفتوح لتوزيع تطبيقات أندرويد (بديل Google Play).
 */
const path = require('path');
const express = require('express');
const session = require('express-session');
const SQLiteStore = require('connect-sqlite3')(session);
const cookieParser = require('cookie-parser');
const helmet = require('helmet');

const config = require('./src/config');
const { i18nMiddleware } = require('./src/i18n');
const { loadUser } = require('./src/auth');
const { csrfMiddleware } = require('./src/csrf');
const { fields: uploadFields } = require('./src/uploads');
const { setSetting, getSetting } = require('./src/db');

const app = express();

app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', config.viewsDir);
app.disable('x-powered-by');

/* ---------- الأمان ---------- */
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://f-droid.org'],
        connectSrc: ["'self'"],
        frameAncestors: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
);
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

/* ---------- الجلسات ---------- */
app.use(
  session({
    store: new SQLiteStore({ db: 'sessions.db', dir: config.dataDir }),
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProd,
      maxAge: 1000 * 60 * 60 * 24 * 30,
    },
    name: 'matjar.sid',
  })
);

/* ---------- الملفات الثابتة ---------- */
app.use('/static', express.static(config.publicDir, { maxAge: config.isProd ? '7d' : 0 }));
app.use(
  '/uploads',
  express.static(config.uploadDir, {
    maxAge: config.isProd ? '30d' : 0,
    setHeaders(res) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  })
);

/* ---------- الوسائط ---------- */
app.use((req, res, next) => {
  res.locals.config = config;
  res.locals.siteName = config.siteName;
  res.locals.siteNameEn = config.siteNameEn;
  res.locals.siteUrl = config.siteUrl;
  next();
});
// تحليل ملفات multipart قبل فحص CSRF حتى تكون الحقول متاحة للج-session
app.use(uploadFields);
app.use(i18nMiddleware);
app.use(loadUser);
app.use(csrfMiddleware);

/* ---------- تبديل اللغة ---------- */
app.get('/lang/:locale', (req, res) => {
  const locale = ['ar', 'en'].includes(req.params.locale) ? req.params.locale : 'ar';
  res.cookie('lang', locale, { maxAge: 1000 * 60 * 60 * 24 * 365, sameSite: 'lax' });
  const back = req.get('referer') || '/';
  res.redirect(back);
});

/* ---------- المسارات ---------- */
app.use('/', require('./src/routes/store'));
app.use('/', require('./src/routes/auth'));
app.use('/publisher', require('./src/routes/publisher'));
app.use('/', require('./src/routes/user'));
app.use('/admin', require('./src/routes/admin'));
app.use('/api/v1', require('./src/routes/api'));

/* ---------- صفحة توثيق الواجهة البرمجية ---------- */
app.get('/api', (req, res) => {
  res.render('api-docs', {
    title: res.locals.t('api_title'),
    siteUrl: config.siteUrl,
    page: 'api',
  });
});

/* ---------- 404 ---------- */
app.use((req, res) => {
  res.status(404).render('errors/404', { title: 'err_404_title', page: '' });
});

/* ---------- معالج الأخطاء ---------- */
app.use((err, req, res, next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    err.message = 'file_too_large';
  }
  console.error('[error]', err && err.message, err && err.stack);
  if (res.headersSent) return next(err);
  if (req.is('application/json') || (req.get('accept') || '').includes('application/json')) {
    return res.status(500).json({ error: 'server_error' });
  }
  return res.status(500).render('errors/500', { title: 'err_500_title' });
});

/* ---------- التشغيل ---------- */
if (require.main === module) {
  if (!getSetting('site_name')) setSetting('site_name', config.siteName);

  /* حساب المدير: يُنشأ تلقائياً من متغيرات البيئة إن وُجد (نشر جديد على Render) */
  try {
    const admin = require('./src/bootstrap').ensureAdminAccount();
    if (admin) {
      console.log(`  ▶  حساب المدير جاهز: ${admin.email}`);
    } else {
      const { db } = require('./src/db');
      const hasAdmin = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n > 0;
      if (!hasAdmin) {
        console.warn('  ! لا يوجد حساب مدير بعد.');
        console.warn('    شغّل "npm run seed" مرة واحدة، أو عيّن ADMIN_EMAIL و ADMIN_PASSWORD في متغيرات البيئة.');
      }
    }
  } catch (err) {
    console.error('! تعذّر تهيئة حساب المدير:', err.message);
  }

  const server = app.listen(config.port, () => {
    console.log(`\n  ${config.siteName} — متجر بديل لـ Google Play`);
    console.log(`  ▶  http://localhost:${config.port}`);
    console.log(`  ▶  API: http://localhost:${config.port}/api/v1\n`);
  });
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
  process.on('SIGINT', () => server.close(() => process.exit(0)));

  /* ---------- الاستيراد التلقائي من فهرس F-Droid ----------
   * يعمل في الخلفية بعد إقلاع الخادم: لا يعطّل التشغيل، ولا يتكرر إن كانت
   * البيانات موجودة. على استضافة Render المجانية (512MB) يبقى الاستيراد
   * خفيفاً لأن الفهرس يُقرأ تدفقياً ولا تُحمَّل ملفات APK.
   */
  require('./src/fdroid')
    .autoImportInBackground((m) => console.log(m))
    .catch(() => {});
}

module.exports = app;
