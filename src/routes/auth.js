'use strict';
/**
 * المصادقة: تسجيل، دخول، خروج، وطلب صلاحية ناشر.
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const auth = require('../auth');
const { db } = require('../db');

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too_many_attempts' },
});

/** يعيد التوجيه بعد الدخول */
function safeNext(target, fallback = '/') {
  const value = String(target || '');
  if (!value.startsWith('/') || value.startsWith('//')) return fallback;
  return value;
}

router.get('/login', (req, res) => {
  if (res.locals.user) return res.redirect('/');
  res.render('auth/login', {
    title: res.locals.t('login_title'),
    next: safeNext(req.query.next),
    error: null,
    values: {},
    page: 'login',
  });
});

router.post('/login', authLimiter, (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const next = safeNext(req.body.next);
  const user = auth.userByEmail(email);

  if (!user || !auth.verifyPassword(password, user.password_hash)) {
    return res.status(401).render('auth/login', {
      title: res.locals.t('login_title'),
      next,
      error: 'login_failed',
      values: { email },
      page: 'login',
    });
  }
  if (user.banned) {
    return res.status(403).render('auth/login', {
      title: res.locals.t('login_title'),
      next,
      error: 'banned_account',
      values: { email },
      page: 'login',
    });
  }

  req.session.regenerate((err) => {
    if (err) throw err;
    req.session.userId = user.id;
    auth.touchLogin(user.id);
    return res.redirect(next);
  });
});

router.get('/register', (req, res) => {
  if (res.locals.user) return res.redirect('/');
  res.render('auth/register', {
    title: res.locals.t('register_cta'),
    error: null,
    values: {},
    publisher: String(req.query.publisher || '') === '1',
    page: 'register',
  });
});

router.post('/register', authLimiter, (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const confirm = String(req.body.confirm_password || '');
  const wantsPublisher = String(req.body.publisher || '') === '1';

  const fail = (error) =>
    res.status(400).render('auth/register', {
      title: res.locals.t('register_cta'),
      error,
      values: { name, email },
      publisher: wantsPublisher,
      page: 'register',
    });

  if (!name) return fail('name_required');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail('email_invalid');
  if (password.length < 6) return fail('password_invalid');
  if (password !== confirm) return fail('password_mismatch');
  if (auth.userByEmail(email)) return fail('email_exists');

  const user = auth.createUser({
    email,
    password,
    name,
    role: 'user',
    publisherStatus: wantsPublisher ? 'pending' : 'none',
  });

  req.session.regenerate((err) => {
    if (err) throw err;
    req.session.userId = user.id;
    return res.redirect(wantsPublisher ? '/publisher' : '/');
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('matjar.sid');
    res.redirect('/');
  });
});

/** طلب ترقية الحساب إلى ناشر */
router.post('/publisher/request', auth.requireAuth, (req, res) => {
  const user = res.locals.user;
  if (user.publisher_status === 'approved') return res.redirect('/publisher');
  if (user.publisher_status === 'pending') return res.redirect('/publisher');
  db.prepare("UPDATE users SET publisher_status = 'pending' WHERE id = ?").run(user.id);
  res.redirect('/publisher?requested=1');
});

module.exports = router;
