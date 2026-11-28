'use strict';
/**
 * الترجمة (i18n): ar / en مع دعم RTL وتبديل اللغة عبر كوكي.
 */
const fs = require('fs');
const path = require('path');
const config = require('./config');

const SUPPORTED = ['ar', 'en'];
const DEFAULT_LOCALE = 'ar';

const cache = {};
function loadLocale(locale) {
  if (!cache[locale]) {
    const file = path.join(config.localesDir, `${locale}.json`);
    cache[locale] = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  return cache[locale];
}

/** اختيار اللغة: كوكي > query ?lang= > Accept-Language > الافتراضي */
function detectLocale(req) {
  const fromQuery = req.query && req.query.lang;
  if (fromQuery && SUPPORTED.includes(fromQuery)) return fromQuery;
  const fromCookie = req.cookies && req.cookies.lang;
  if (fromCookie && SUPPORTED.includes(fromCookie)) return fromCookie;
  const header = req.get('accept-language') || '';
  if (/^en|en-|-en/i.test(header)) return 'en';
  return DEFAULT_LOCALE;
}

/** وسيط Express: يضبط t() و res.locals حسب اللغة الحالية */
function i18nMiddleware(req, res, next) {
  const locale = detectLocale(req);
  const dict = loadLocale(locale);
  req.locale = locale;
  res.locals.locale = locale;
  res.locals.dir = locale === 'ar' ? 'rtl' : 'ltr';
  res.locals.isRTL = locale === 'ar';
  res.locals.otherLocale = locale === 'ar' ? 'en' : 'ar';
  res.locals.switchLangUrl = (req.path || '/') + (req.url && req.url.includes('?') ? '?' + req.url.split('?')[1] : '');
  res.locals.t = (key, vars) => translate(dict, key, vars, locale);
  next();
}

/**
 * دالة الترجمة مع دعم المتغيرات {name}
 * إذا لم يوجد المفتاح، يُعاد النص العربي (مفتاحه) كـ fallback حتى لا تظهر مفاتيح غريبة.
 */
function translate(dict, key, vars = {}, locale = DEFAULT_LOCALE) {
  let text = dict[key];
  if (text === undefined) {
    const fallback = loadLocale(DEFAULT_LOCALE)[key];
    text = fallback !== undefined ? fallback : key;
  }
  if (vars && typeof vars === 'object') {
    for (const [k, v] of Object.entries(vars)) {
      text = text.split(`{${k}}`).join(String(v));
    }
  }
  return text;
}

/** يحوّل نص الحقل ثنائي اللغة (ar/en) حسب اللغة الحالية */
function pick(field, locale = DEFAULT_LOCALE) {
  if (!field) return '';
  if (typeof field === 'object') {
    return field[locale] || field[DEFAULT_LOCALE] || '';
  }
  return String(field);
}

module.exports = { i18nMiddleware, translate, pick, SUPPORTED, DEFAULT_LOCALE };
