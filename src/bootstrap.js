'use strict';
/**
 * تهيئة المتجر عند أول تشغيل على استضافة جديدة (Render مثلاً).
 *
 * على Render المجاني يبدأ القرص فارغاً في كل نشر جديد، فلا يوجد مدير للمتجر
 * ولا بيانات. الحل: تمرير بيانات المدير عبر متغيرات البيئة ليُنشأ الحساب
 * تلقائياً عند الإقلاع.
 *
 *   ADMIN_EMAIL=admin@example.com
 *   ADMIN_PASSWORD=كلمة-مرور-قوية
 *   ADMIN_NAME=اسم المدير
 */
const auth = require('./auth');

/**
 * ينشئ حساب المدير إن لزم الأمر (أو يعيد الحساب الموجود).
 * لا يفعل شيئاً إن لم تُضبط المتغيرات.
 * @returns {object|null} حساب المدير أو null
 */
function ensureAdminAccount() {
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || '');
  if (!email || !password) return null;

  const existing = auth.userByEmail(email);
  if (existing) {
    if (existing.role !== 'admin') {
      auth.db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(existing.id);
    }
    return auth.userById(existing.id);
  }

  return auth.createUser({
    email,
    password,
    name: String(process.env.ADMIN_NAME || 'مدير المتجر').trim() || 'مدير المتجر',
    role: 'admin',
    publisherStatus: 'approved',
  });
}

module.exports = { ensureAdminAccount };
