'use strict';
/**
 * المصادقة: تجزئة كلمات المرور (scrypt)، الجلسات، وحراس الصلاحيات.
 */
const crypto = require('crypto');
const { db } = require('./db');

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

/** يولّد بصمة كلمة مرور بصيغة: scrypt$N$r$p$salt$hash */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt}$${hash.toString('hex')}`;
}

/** يتحقق من كلمة المرور مقابل بصمتها (مقارنة ثابتة الزمن) */
function verifyPassword(password, stored) {
  try {
    const [scheme, N, r, p, salt, hash] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const expected = Buffer.from(hash, 'hex');
    const actual = crypto.scryptSync(password, salt, expected.length, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
      maxmem: 64 * 1024 * 1024,
    });
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

const findByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
const findById = db.prepare('SELECT * FROM users WHERE id = ?');

const userByEmail = (email) => findByEmail.get(String(email || '').trim().toLowerCase());
const userById = (id) => findById.get(id);

function createUser({ email, password, name, role = 'user', publisherStatus = 'none' }) {
  const info = db
    .prepare(
      `INSERT INTO users (email, password_hash, name, role, publisher_status)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(
      String(email).trim().toLowerCase(),
      hashPassword(password),
      String(name).trim(),
      role,
      publisherStatus
    );
  return userById(info.lastInsertRowid);
}

/** يحدّث آخر دخول */
function touchLogin(id) {
  db.prepare("UPDATE users SET last_login = datetime('now') WHERE id = ?").run(id);
}

/* ---------- حراس الصلاحيات ---------- */

/** يحمّل المستخدم الحالي من الجلسة إلى res.locals.user */
function loadUser(req, res, next) {
  const uid = req.session && req.session.userId;
  res.locals.user = uid ? userById(uid) : null;
  if (res.locals.user && res.locals.user.banned) {
    // الحساب موقوف: نخرج من الجلسة
    req.session.destroy(() => {});
    res.locals.user = null;
  }
  next();
}

/** يتطلب تسجيل دخول */
function requireAuth(req, res, next) {
  if (res.locals.user) return next();
  const back = encodeURIComponent(req.originalUrl || '/');
  return res.redirect(`/login?next=${back}`);
}

/** يتطلب صلاحية ناشر (حساب ناشر معتمد) */
function requirePublisher(req, res, next) {
  const user = res.locals.user;
  if (!user) {
    const back = encodeURIComponent(req.originalUrl || '/');
    return res.redirect(`/login?next=${back}`);
  }
  if (user.role === 'admin') return next();
  if (user.publisher_status !== 'approved') {
    return res.status(403).render('errors/403', { title: 'publisher_required', page: '' });
  }
  return next();
}

/** يتطلب صلاحية مدير */
function requireAdmin(req, res, next) {
  if (res.locals.user && res.locals.user.role === 'admin') return next();
  return res.status(403).render('errors/403', { title: 'admin_required', page: '' });
}

module.exports = {
  db,
  hashPassword,
  verifyPassword,
  createUser,
  userByEmail,
  userById,
  touchLogin,
  loadUser,
  requireAuth,
  requirePublisher,
  requireAdmin,
};
