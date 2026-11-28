'use strict';
/**
 * حساب المستخدم: المكتبة، المفضلة، التقييمات، والإعدادات.
 */
const express = require('express');
const { db } = require('../db');
const Q = require('../queries');
const auth = require('../auth');
const helpers = require('../helpers');
const { pick } = require('../i18n');

const router = express.Router();

/* ---------- المكتبة ---------- */
router.get('/library', auth.requireAuth, (req, res) => {
  const locale = req.locale;
  const apps = Q.favoritesOfUser(res.locals.user.id).map((a) => ({
    ...a,
    title: pick({ ar: a.title_ar, en: a.title_en }, locale),
    rating: Q.ratingOf(a),
    downloadsLabel: helpers.formatCount(a.downloads, locale),
    addedLabel: helpers.formatDate(a.favorited_at, locale),
  }));
  res.render('library', {
    title: res.locals.t('lib_title'),
    apps,
    page: 'library',
  });
});

/* ---------- تبديل المفضلة ---------- */
router.post('/favorites/toggle', auth.requireAuth, (req, res) => {
  const appId = Number(req.body.app_id);
  const app = Q.appById(appId);
  if (!app) return res.status(404).json({ error: 'not_found' });

  const userId = res.locals.user.id;
  const wasFavorite = Q.isFavorite(userId, appId);
  if (wasFavorite) Q.removeFavorite(userId, appId);
  else Q.addFavorite(userId, appId);

  if (req.is('application/json') || req.get('accept')?.includes('application/json')) {
    return res.json({ favorite: !wasFavorite, app_id: appId });
  }
  return res.redirect(req.get('referer') || `/app/${app.package_name}`);
});

/* ---------- إرسال / تعديل تقييم ---------- */
router.post('/app/:package/review', auth.requireAuth, (req, res, next) => {
  const app = Q.appByPackage(req.params.package);
  if (!app) return next();

  const rating = Math.min(5, Math.max(1, Number(req.body.rating) || 0));
  if (!rating) return res.redirect(`/app/${app.package_name}#reviews`);
  const title = String(req.body.title || '').trim().slice(0, 120);
  const body = String(req.body.body || '').trim().slice(0, 4000);
  const userId = res.locals.user.id;

  const existing = Q.reviewOfUser(app.id, userId);
  if (existing) {
    const delta = rating - existing.rating;
    db.prepare('UPDATE reviews SET rating=?, title=?, body=?, updated_at=datetime(\'now\') WHERE id=?').run(
      rating,
      title,
      body,
      existing.id
    );
    db.prepare('UPDATE apps SET rating_sum = rating_sum + ?, rating_count = rating_count WHERE id = ?').run(
      delta,
      app.id
    );
  } else {
    db.prepare(
      'INSERT INTO reviews (app_id, user_id, rating, title, body) VALUES (?,?,?,?,?)'
    ).run(app.id, userId, rating, title, body);
    db.prepare('UPDATE apps SET rating_sum = rating_sum + ?, rating_count = rating_count + 1 WHERE id = ?').run(
      rating,
      app.id
    );
  }

  return res.redirect(`/app/${app.package_name}#reviews`);
});

/* ---------- حذف تقييم ---------- */
router.post('/app/:package/review/delete', auth.requireAuth, (req, res, next) => {
  const app = Q.appByPackage(req.params.package);
  if (!app) return next();
  const userId = res.locals.user.id;
  const existing = Q.reviewOfUser(app.id, userId);
  if (existing) {
    db.prepare('DELETE FROM reviews WHERE id = ?').run(existing.id);
    db.prepare('UPDATE apps SET rating_sum = rating_sum - ?, rating_count = MAX(0, rating_count - 1) WHERE id = ?').run(
      existing.rating,
      app.id
    );
  }
  return res.redirect(`/app/${app.package_name}#reviews`);
});

/* ---------- الإعدادات ---------- */
router.get('/account', auth.requireAuth, (req, res) => {
  res.render('account', {
    title: res.locals.t('acc_title'),
    saved: String(req.query.saved || '') === '1',
    passwordChanged: String(req.query.pw === '1') === '1',
    page: 'account',
  });
});

router.post('/account', auth.requireAuth, (req, res) => {
  const name = String(req.body.name || '').trim();
  const bio = String(req.body.bio || '').trim().slice(0, 400);
  const website = String(req.body.website || '').trim().slice(0, 200);
  if (name) {
    db.prepare('UPDATE users SET name=?, bio=?, website=? WHERE id=?').run(
      name,
      bio,
      website,
      res.locals.user.id
    );
  }
  res.redirect('/account?saved=1');
});

router.post('/account/password', auth.requireAuth, (req, res) => {
  const oldPassword = String(req.body.old_password || '');
  const newPassword = String(req.body.new_password || '');
  const user = res.locals.user;

  if (!auth.verifyPassword(oldPassword, user.password_hash)) {
    return res.status(400).render('account', {
      title: res.locals.t('acc_title'),
      saved: false,
      passwordChanged: false,
      error: 'acc_wrong_password',
      page: 'account',
    });
  }
  if (newPassword.length < 6) {
    return res.status(400).render('account', {
      title: res.locals.t('acc_title'),
      saved: false,
      passwordChanged: false,
      error: 'password_invalid',
      page: 'account',
    });
  }
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(auth.hashPassword(newPassword), user.id);
  return res.redirect('/account?pw=1');
});

module.exports = router;
