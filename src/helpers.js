'use strict';
/**
 * دوال مساعدة عامة: تنسيق، توليد slug، ترقيم الصفحات، إلخ.
 */

const AR = 'ar-u-nu-latn';

/** يولّد slug آمن من عنوان عربي أو إنجليزي */
function slugify(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

/** تنسيق الأرقام الكبيرة (1.2K / 3.4M) */
function formatCount(n, locale = 'ar') {
  const num = Number(n) || 0;
  const fmt = (v) => new Intl.NumberFormat(locale === 'ar' ? AR : 'en').format(v);
  if (num >= 1_000_000) return fmt(Math.round((num / 1_000_000) * 10) / 10) + 'M';
  if (num >= 1_000) return fmt(Math.round((num / 1_000) * 10) / 10) + 'K';
  return fmt(num);
}

/** تنسيق عدد كامل بفواصل الآلاف */
function formatFull(n, locale = 'ar') {
  return new Intl.NumberFormat(locale === 'ar' ? AR : 'en').format(Number(n) || 0);
}

/** تنسيق حجم الملف */
function formatBytes(bytes, locale = 'ar') {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = Number(bytes) || 0;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  const num = Math.round(value * 10) / 10;
  const formatted = new Intl.NumberFormat(locale === 'ar' ? AR : 'en', { maximumFractionDigits: 1 }).format(num);
  return `${formatted} ${units[i]}`;
}

/** تنسيق التاريخ */
function formatDate(value, locale = 'ar') {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(String(value).replace(' ', 'T') + 'Z');
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar' : 'en-GB', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

/** تنسيق التوقيت من UTC إلى وقت محلي للزائر */
function toLocal(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value).replace(' ', 'T') + 'Z');
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString('sv-SE'); // YYYY-MM-DD HH:mm:ss
}

/** ترقيم الصفحات */
function pagination({ total, page, perPage }) {
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(Math.max(1, page), totalPages);
  const start = (current - 1) * perPage + 1;
  const end = Math.min(current * perPage, total);
  return { totalPages, current, start, end, hasPrev: current > 1, hasNext: current < totalPages };
}

/** يقصّ نصاً طويلاً */
function truncate(text, len = 160) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > len ? s.slice(0, len - 1).trimEnd() + '…' : s;
}

/** متوسط التقييم */
function ratingOf(row) {
  if (!row || !row.rating_count) return 0;
  return Math.round((row.rating_sum / row.rating_count) * 10) / 10;
}

/** يتحقق من صيغة اسم الحزمة: com.example.app */
function isValidPackageName(name) {
  return /^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(String(name || '').trim());
}

/** يستخرج النسخة من APK binary XML (محاولة مبسطة) */
function extractVersionFromApk(buffer) {
  try {
    const text = buffer.toString('latin1');
    const match = text.match(/versionName'?[:=]\s*"?([0-9][0-9A-Za-z.\-_+]*)/);
    if (match) return match[1];
    const code = text.match(/versionCode'?[:=]\s*"?([0-9]{1,10})/);
    if (code) return code[1];
  } catch {
    /* تجاهل */
  }
  return '';
}

/** يبني رابط صفحة التطبيق */
function appUrl(app) {
  return `/app/${encodeURIComponent(app.package_name)}`;
}

module.exports = {
  slugify,
  formatCount,
  formatFull,
  formatBytes,
  formatDate,
  toLocal,
  pagination,
  truncate,
  ratingOf,
  isValidPackageName,
  extractVersionFromApk,
  appUrl,
};
