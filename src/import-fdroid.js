'use strict';
/**
 * استيراد تطبيقات F-Droid إلى قاعدة بيانات المتجر.
 *
 * التشغيل:
 *   npm run import:fdroid                 استيراد (أو تحديث).apps
 *   npm run import:fdroid -- --limit 5000 حدّ أقصى مختلف
 *   npm run import:fdroid -- --force      تحديث حتى لو كان الفهرس هو نفسه
 *   npm run import:fdroid -- --status     عرض حالة الاستيراد فقط
 *
 * ملاحظة: الاستيراد عملية idempotent — تشغيله مرة أخرى يُحدّث البيانات
 * ولا يُكرّرها. مدة التنفيذ المعتادة: من 30 إلى 90 ثانية.
 */
const fdroid = require('./fdroid');
const { db } = require('./db');

function printStatus() {
  const row = db.prepare("SELECT COUNT(*) AS n FROM apps WHERE source = 'fdroid'").get();
  const versions = db
    .prepare(
      "SELECT COUNT(*) AS n FROM app_versions v JOIN apps a ON a.id = v.app_id WHERE a.source = 'fdroid'"
    )
    .get();
  const cats = db
    .prepare(
      `SELECT c.slug, c.name_ar, c.name_en, COUNT(a.id) AS n
         FROM categories c LEFT JOIN apps a ON a.category_id = c.id AND a.source = 'fdroid'
        GROUP BY c.id ORDER BY n DESC`
    )
    .all();
  const last = db.prepare("SELECT value FROM settings WHERE key = 'fdroid_imported_at'").get();

  console.log('\n  حالة استيراد F-Droid');
  console.log('  ────────────────────────');
  console.log(`  الفهرس     : ${fdroid.INDEX_URL}`);
  console.log(`  المستودع  : ${fdroid.REPO_BASE}`);
  console.log(`  حد الاستيراد: ${fdroid.LIMIT}`);
  console.log(`  آخر استيراد: ${last ? last.value : 'لم يتم بعد'}`);
  console.log(`  عدد التطبيقات: ${row.n}`);
  console.log(`  عدد النسخ   : ${versions.n}`);
  console.log('  حسب التصنيف:');
  for (const c of cats) {
    console.log(`    ${String(c.name_ar).padEnd(16)} ${String(c.n).padStart(6)}   (${c.slug})`);
  }
  console.log('');
}

async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--status')) {
    printStatus();
    return;
  }

  const limitArg = args.find((a) => a.startsWith('--limit='));
  const limit = limitArg ? Number(limitArg.split('=')[1]) : undefined;
  const force = args.includes('--force');

  console.log('\n  استيراد F-Droid → متجر Matjar');
  console.log('  ──────────────────────────────\n');

  const result = await fdroid.runImport({
    limit,
    force,
    log: (m) => console.log(m),
  });

  console.log('\n  ✔ انتهى الاستيراد بنجاح');
  console.log(`    مُسح: ${result.scanned} | مُختار: ${result.selected} | محفوظ: ${result.saved}`);
  console.log(`    نسخ: ${result.versions} | الزمن: ${result.seconds} ثانية\n`);
}

main().catch((err) => {
  console.error('\n  ✖ فشل الاستيراد:', err && err.message);
  console.error(err && err.stack ? err.stack : '');
  process.exit(1);
});
