'use strict';
/**
 * رفع الملفات: APK + الأيقونة + لقطات الشاشة.
 * الأسماء تُولَّد داخلياً (لا نثق باسم الملف الأصلي) وتُحفظ في مجلدات منفصلة لكل نوع.
 */
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const multer = require('multer');
const config = require('./config');

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function targetDir(fieldname) {
  if (fieldname === 'apk') return config.apkDir;
  if (fieldname === 'icon') return config.iconDir;
  return config.shotDir;
}

function extOf(originalname) {
  return path.extname(String(originalname || '')).toLowerCase();
}

const storage = multer.diskStorage({
  destination(req, file, cb) {
    const dir = targetDir(file.fieldname);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename(req, file, cb) {
    const ext =
      file.fieldname === 'apk'
        ? '.apk'
        : IMAGE_EXT.has(extOf(file.originalname))
          ? extOf(file.originalname)
          : '.bin';
    cb(null, `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: config.maxApkBytes,
    files: 8,
    fields: 40,
  },
  fileFilter(req, file, cb) {
    if (file.fieldname === 'apk') {
      if (extOf(file.originalname) !== '.apk') {
        return cb(new Error('apk_bad_extension'));
      }
      return cb(null, true);
    }
    if (!IMAGE_EXT.has(extOf(file.originalname)) || !IMAGE_MIME.has(file.mimetype)) {
      return cb(new Error('image_bad_type'));
    }
    return cb(null, true);
  },
});

/** حقول الرفع */
const fields = upload.fields([
  { name: 'apk', maxCount: 1 },
  { name: 'icon', maxCount: 1 },
  { name: 'screenshots', maxCount: 6 },
]);

/** يتحقق من حجم ملفات الصور (أصغر من حد الـ APK) */
function checkImageSizes(req) {
  const files = [];
  for (const list of Object.values(req.files || {})) {
    for (const f of list) files.push(f);
  }
  for (const f of files) {
    if (f.fieldname !== 'apk' && f.size > config.maxIconBytes) {
      return `${f.fieldname}:image_too_large`;
    }
  }
  return null;
}

module.exports = { fields, checkImageSizes, IMAGE_EXT, targetDir };
