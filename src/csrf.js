'use strict';
/**
 * حماية CSRF: رمز لكل جلسة، يُتحقق منه في كل طلبات POST.
 * الطريقة: double-submit — الرمز موجود في الجلسة وفيhidden input.
 */
const crypto = require('crypto');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function csrfMiddleware(req, res, next) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  res.locals.csrfToken = req.session.csrfToken;
  req.csrfToken = req.session.csrfToken;

  if (SAFE_METHODS.has(req.method)) return next();

  const sent =
    (req.body && req.body._csrf) ||
    req.get('x-csrf-token') ||
    req.get('x-xsrf-token');

  const expected = req.session.csrfToken;
  const valid =
    typeof sent === 'string' &&
    sent.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected));

  if (!valid) {
    const wantsJson = req.is('application/json') || req.get('accept')?.includes('application/json');
    if (wantsJson) {
      return res.status(403).json({ error: 'invalid_csrf_token' });
    }
    return res.status(403).render('errors/403', { title: 'invalid_csrf', page: '' });
  }
  return next();
}

module.exports = { csrfMiddleware };
