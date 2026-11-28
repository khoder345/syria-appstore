'use strict';
/**
 * فحص ملفات APK: نتأكد أنها أرشيف ZIP صالح يحتوي على AndroidManifest.xml
 * (حماية من رفع ملفات عشوائية أو خبيثة).
 */
const fs = require('fs');
const crypto = require('crypto');
const yauzl = require('yauzl');

const ZIP_MAGIC = Buffer.from([0x50, 0x4b]); // "PK"

/** يحسب بصمة SHA-256 للملف */
function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

/**
 * يفتح الأرشيف(zip) ويقرأ قائمة الملفات.
 * @returns {Promise<{entries: string[], hasManifest: boolean}>}
 */
function listZipEntries(filePath) {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: true }, (err, zipfile) => {
      if (err) return reject(err);
      const entries = [];
      let hasManifest = false;
      zipfile.readEntry();
      zipfile.on('entry', (entry) => {
        entries.push(entry.fileName);
        if (entry.fileName === 'AndroidManifest.xml' || entry.fileName.endsWith('/AndroidManifest.xml')) {
          hasManifest = true;
        }
        zipfile.readEntry();
      });
      zipfile.on('end', () => resolve({ entries, hasManifest }));
      zipfile.on('error', reject);
    });
  });
}

/**
 * تحقّق كامل من ملف APK.
 * @returns {Promise<{valid: boolean, reason?: string, sha256?: string, entries?: number}>}
 */
async function validateApk(filePath, { maxBytes }) {
  const stat = fs.statSync(filePath);
  if (stat.size === 0) return { valid: false, reason: 'apk_empty' };
  if (stat.size > maxBytes) return { valid: false, reason: 'apk_too_large' };

  // التحقق من ترويسة ZIP
  const fd = fs.openSync(filePath, 'r');
  const header = Buffer.alloc(4);
  fs.readSync(fd, header, 0, 4, 0);
  fs.closeSync(fd);
  if (!header.slice(0, 2).equals(ZIP_MAGIC)) return { valid: false, reason: 'apk_not_zip' };

  let listed;
  try {
    listed = await listZipEntries(filePath);
  } catch {
    return { valid: false, reason: 'apk_corrupt' };
  }
  if (!listed.hasManifest) return { valid: false, reason: 'apk_no_manifest' };
  if (!listed.entries.some((e) => e.startsWith('classes'))) {
    return { valid: false, reason: 'apk_no_dex' };
  }
  return {
    valid: true,
    sha256: await sha256File(filePath),
    entries: listed.entries.length,
  };
}

module.exports = { validateApk, sha256File, listZipEntries };
