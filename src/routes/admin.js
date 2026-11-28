'use strict';
/**
 * لوحة الإدارة: مراجعة applications، إدارة المستخدمين، إحصاءات.
 */
const express = require('express');
const { db } = require('../db');
const Q = require('../queries');
const auth = require('../auth');
const helpers = require('../helpers');
const { pick } = require('../i18n');

const router = express.Router();

router.use(auth.requireAdmin);

/* ---------- لوحة الإدارة ---------- */
router.get('/', (req, res) => {
  const locale = req.locale;
  const stats = Q.stats();
  const pending = Q.pendingApps().map((a) => ({
    ...a,
    title: pick({ ar: a.title_ar, en: a.title_en }, locale),
    publisher: a.publisher_name,
    dateLabel: helpers.formatDate(a.created_at, locale),
  }));
  const events = Q.downloadEventsByDay(14);

  res.render('admin/dashboard', {
    title: res.locals.t('admin_dashboard'),
    stats,
    pending,
    events,
    publisherRequests: Q.publisherRequests(),
    page: 'admin',
  });
});

/* ---------- كل التطبيقات ---------- */
router.get('/apps', (req, res) => {
  const locale = req.locale;
  const apps = Q.allApps().map((a) => ({
    ...a,
    title: pick({ ar: a.title_ar, en: a.title_en }, locale),
    publisher: a.publisher_name,
    rating: Q.ratingOf(a),
    downloadsLabel: helpers.formatCount(a.downloads, locale),
  }));
  res.render('admin/apps', { title: res.locals.t('admin_all_apps'), apps, page: 'admin' });
});

/* ---------- الحالة والإجراءات ---------- */
router.post('/apps/:id/status', (req, res) => {
  const app = Q.appById(Number(req.params.id));
  if (!app) return res.status(404).redirect('/admin/apps');

  const action = String(req.body.action || '');
  const note = String(req.body.note || '').trim().slice(0, 500);

  switch (action) {
    case 'approve': {
      db.prepare("UPDATE apps SET status='live', status_note='', updated_at=datetime('now') WHERE id=?").run(app.id);
      // نشر النسخة الأحدث
      const latest = db
        .prepare(
          "SELECT id FROM app_versions WHERE app_id=? AND status='pending' ORDER BY version_code DESC, id DESC LIMIT 1"
        )
        .get(app.id);
      if (latest) {
        db.prepare("UPDATE app_versions SET status='live' WHERE id=?").run(latest.id);
        db.prepare(
          "UPDATE app_versions SET status='rejected' WHERE app_id=? AND status='pending' AND id<>?"
        ).run(app.id, latest.id);
      }
      break;
    }
    case 'reject':
      db.prepare("UPDATE apps SET status='rejected', status_note=?, updated_at=datetime('now') WHERE id=?").run(
        note,
        app.id
      );
      break;
    case 'suspend':
      db.prepare("UPDATE apps SET status='suspended', updated_at=datetime('now') WHERE id=?").run(app.id);
      break;
    case 'activate':
      db.prepare("UPDATE apps SET status='live', updated_at=datetime('now') WHERE id=?").run(app.id);
      break;
    case 'feature':
      db.prepare('UPDATE apps SET featured=1 WHERE id=?').run(app.id);
      break;
    case 'unfeature':
      db.prepare('UPDATE apps SET featured=0 WHERE id=?').run(app.id);
      break;
    default:
      break;
  }

  if (req.is('application/json') || req.get('accept')?.includes('application/json')) {
    return res.json({ ok: true, action });
  }
  return res.redirect(req.get('referer') || '/admin');
});

/* ---------- المستخدمون ---------- */
router.get('/users', (req, res) => {
  const locale = req.locale;
  const users = Q.allUsers().map((u) => ({
    ...u,
    joinedLabel: helpers.formatDate(u.created_at, locale),
  }));
  res.render('admin/users', { title: res.locals.t('admin_users'), users, page: 'admin' });
});

router.post('/users/:id/role', (req, res) => {
  const user = auth.userById(Number(req.params.id));
  if (!user) return res.status(404).redirect('/admin/users');

  const action = String(req.body.action || '');
  switch (action) {
    case 'make_publisher':
      db.prepare("UPDATE users SET publisher_status='approved' WHERE id=?").run(user.id);
      break;
    case 'revoke_publisher':
      db.prepare("UPDATE users SET publisher_status='none' WHERE id=?").run(user.id);
      break;
    case 'make_admin':
      db.prepare("UPDATE users SET role='admin' WHERE id=?").run(user.id);
      break;
    case 'revoke_admin':
      db.prepare("UPDATE users SET role='user' WHERE id=?").run(user.id);
      break;
    case 'ban':
      db.prepare('UPDATE users SET banned=1 WHERE id=?').run(user.id);
      break;
    case 'unban':
      db.prepare('UPDATE users SET banned=0 WHERE id=?').run(user.id);
      break;
    default:
      break;
  }
  res.redirect(req.get('referer') || '/admin/users');
});

/* ---------- طلبات الناشر ---------- */
router.post('/publishers/:id/approve', (req, res) => {
  const user = auth.userById(Number(req.params.id));
  if (!user) return res.status(404).redirect('/admin');
  db.prepare("UPDATE users SET publisher_status='approved' WHERE id=?").run(user.id);
  res.redirect(req.get('referer') || '/admin');
});

router.post('/publishers/:id/reject', (req, res) => {
  const user = auth.userById(Number(req.params.id));
  if (!user) return res.status(404).redirect('/admin');
  db.prepare("UPDATE users SET publisher_status='rejected' WHERE id=?").run(user.id);
  res.redirect(req.get('referer') || '/admin');
});

module.exports = router;
