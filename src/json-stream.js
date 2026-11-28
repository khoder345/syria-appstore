'use strict';
/**
 * ماسح JSON تدفقي (Streaming JSON scanner)
 * -----------------------------------------------------------------------------
 * يقرأ تدفّق بايتات (ملف أو استجابة HTTP) ويصدّر عناصر من بنية JSON على
 * المستوى الأعلى واحداً تلو الأخرى — دون تحميل الملف كاملاً في الذاكرة.
 *
 * السبب: فهرس F-Droid الرسمي (index-v1.json / index-v2.json) حجمه ~75-78
 * ميغابايت، و‏JSON.parse لكامله يستهلك مئات الميغابايت من الذاكرة — وهو غير
 * مقبول على استضافة Render المجانية (512MB RAM). هنا تبقى الذاكرة شبه ثابتة
 * مهما كبر الملف: ذاكرة العنصر الواحد فقط + مخزن قراءة.
 *
 * الاستخدام:
 *   const { streamJsonArray, streamJsonObject } = require('./json-stream');
 *
 *   // مصفوفة على المستوى الأعلى: "apps": [ {...}, {...} ]
 *   for await (const app of streamJsonArray(stream, 'apps')) { ... }
 *
 *   // كائن على المستوى الأعلى: "packages": { "com.x": {...}, ... }
 *   for await (const entry of streamJsonObject(stream, 'packages')) {
 *     // entry = { key: 'com.x', value: {...} }
 *   }
 */
const { StringDecoder } = require('string_decoder');

const WS = new Set([' ', '\t', '\n', '\r']);

/**
 * المحرك الداخلي: يمر على الحرف حرفاً ويصدّر عناصر حسب نوع البنية المطلوبة.
 * @param {AsyncIterable<Buffer|string>} input تدفّق البايتات
 * @param {string} key اسم البنية المطلوبة داخل الكائن الجذري
 * @param {'array'|'object'} kind نوع البنية المطلوبة
 */
async function* streamTopLevel(input, key, kind) {
  const decoder = new StringDecoder('utf8');

  let depth = 0;            // عمق الحاويات (الكائن الجذري = 1)
  let inRoot = false;       // هل دخلنا الكائن الجذري
  let inString = false;     // داخل سلسلة نصية
  let escaped = false;      // محرف الهروب السابق
  let strRaw = '';           // نص السلسلة الخام (لاشتقاق المفتاح)
  let isValueString = false;// السلسلة الحالية قيمة لا مفتاح
  let lastKey = null;       // آخر مفتاح على المستوى الجذري
  let awaitValue = false;   // ننتظر قيمة المفتاح التالي
  let skipping = false;     // داخل قيمة متخطّاة
  let skipDepth = 0;        // عمق القيمة المتخطّاة

  let mode = 'root';        // root | array | object
  let objKey = null;        // المفتاح الجاري في وضع الكائن
  let expectKey = false;    // في وضع الكائن: ننتظر مفتاحاً

  let collecting = false;   // نجمع قيمة خام
  let collectKind = null;   // container | string | primitive
  let collectDepth = 0;
  let collectBuf = '';      // نجمع النص الخام في سلسلة واحدة (كفاءة الذاكرة)
  let collectBytes = 0;

  const maxElementBytes = 8 * 1024 * 1024;

  const iter =
    typeof input[Symbol.asyncIterator] === 'function'
      ? input[Symbol.asyncIterator]()
      : (async function* () {
          for await (const c of input) yield c;
        })();

  /** ينهي جمع قيمة ويعيد نصها الخام */
  const finishCollect = () => {
    const raw = collectBuf;
    collecting = false;
    collectKind = null;
    collectBuf = '';
    collectBytes = 0;
    collectDepth = 0;
    return raw;
  };

  const parseCollected = (raw, what) => {
    const text = raw.trim();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (err) {
      throw new Error(`تعذّر تحليل ${what}: ${err.message}`);
    }
  };

  for await (const chunk of iter) {
    const text = Buffer.isBuffer(chunk) ? decoder.write(chunk) : String(chunk);

    for (let i = 0; i < text.length; i++) {
      const c = text[i];

      /* ================= داخل سلسلة نصية ================= */
      if (inString) {
        /* محرف هروب: يُنسخ كما هو */
        if (escaped) {
          if (collecting) {
            collectBuf += c;
            collectBytes += 1;
          } else {
            strRaw += c;
          }
          escaped = false;
          continue;
        }
        /* محرف الهروب نفسه */
        if (c === '\\') {
          if (collecting) {
            collectBuf += c;
            collectBytes += 1;
          } else {
            strRaw += c;
          }
          escaped = true;
          continue;
        }
        /* إغلاق السلسلة */
        if (c === '"') {
          inString = false;
          if (collecting) {
            collectBuf += '"';
            collectBytes += 1;
            if (collectKind === 'string') {
              const raw = finishCollect();
              const value = parseCollected(raw, 'سلسلة');
              if (mode === 'array') {
                yield value;
              } else {
                yield { key: objKey, value };
                objKey = null;
              }
            }
          } else {
            const text2 = strRaw;
            strRaw = '';
            if (mode === 'object' && expectKey) {
              try {
                objKey = JSON.parse('"' + text2 + '"');
              } catch {
                objKey = text2;
              }
              expectKey = false;
            } else if (!isValueString && !skipping && depth === 1) {
              try {
                lastKey = JSON.parse('"' + text2 + '"');
              } catch {
                lastKey = text2;
              }
            }
            isValueString = false;
          }
          continue;
        }
        /* محرف عادي داخل السلسلة */
        if (collecting) {
          collectBuf += c;
          collectBytes += 1;
        } else {
          strRaw += c;
        }
        continue;
      }

      /* ================= تخطي قيمة ================= */
      if (skipping) {
        if (c === '{' || c === '[') skipDepth += 1;
        else if (c === '}' || c === ']') {
          skipDepth -= 1;
          if (skipDepth === 0) skipping = false;
        } else if (c === '"') {
          inString = true;
          escaped = false;
          strRaw = '';
          isValueString = true;
        }
        continue;
      }

      /* ================= بداية سلسلة ================= */
      if (c === '"') {
        inString = true;
        escaped = false;
        strRaw = '';
        isValueString = awaitValue;
        if (awaitValue) awaitValue = false;
        if (collecting) {
          collectBuf += '"';
          collectBytes += 1;
          if (collectKind !== 'container') collectKind = 'string';
        }
        continue;
      }

      /* ================= جمع قيمة ================= */
      if (collecting) {
        if (collectKind === 'container') {
          collectBuf += c;
          collectBytes += 1;
          if (c === '{' || c === '[') collectDepth += 1;
          else if (c === '}' || c === ']') {
            collectDepth -= 1;
            if (collectDepth === 0) {
              const raw = finishCollect();
              const value = parseCollected(raw, 'قيمة');
              if (mode === 'array') {
                yield value;
              } else {
                yield { key: objKey, value };
                objKey = null;
              }
            }
          }
        } else {
          // قيمة ابتدائية (رقم/منطقي/null)
          if (c === ',' || c === '}' || c === ']') {
            const raw = finishCollect();
            const value = parseCollected(raw, 'قيمة');
            if (mode === 'array') {
              yield value;
            } else {
              yield { key: objKey, value };
              objKey = null;
            }
            // نُعيد معالجة المحرف الحالي في السياق الجديد
            i -= 1;
            continue;
          }
          collectBuf += c;
          collectBytes += 1;
        }
        if (collectBytes > maxElementBytes) {
          throw new Error('عنصر JSON أكبر من الحد المسموح');
        }
        continue;
      }

      /* ================= وضع الكائن الهدف ================= */
      if (mode === 'object') {
        if (expectKey) {
          if (WS.has(c)) continue;
          if (c === ',') continue;
          if (c === '}') {
            mode = 'root';
            depth -= 1;
            continue;
          }
          expectKey = false;
          // المفتاح يقرأ عبر فرع السلسلة أعلاه
          inString = true;
          escaped = false;
          strRaw = '';
          isValueString = false;
          continue;
        }
        if (c === ':') {
          awaitValue = true;
          continue;
        }
        if (c === ',') {
          expectKey = true;
          continue;
        }
        if (c === '}') {
          mode = 'root';
          depth -= 1;
          continue;
        }
        if (awaitValue) {
          if (WS.has(c)) continue;
          awaitValue = false;
          if (c === '{' || c === '[') {
            collecting = true;
            collectKind = 'container';
            collectDepth = 1;
            collectBuf = c;
            collectBytes = 1;
            continue;
          }
          if (c === '"') {
            inString = true;
            escaped = false;
            strRaw = '';
            isValueString = true;
            collecting = true;
            collectKind = 'string';
            collectDepth = 0;
            collectBuf = '';
            collectBytes = 0;
            continue;
          }
          collecting = true;
          collectKind = 'primitive';
          collectDepth = 0;
          collectBuf = '';
          collectBytes = 0;
          continue;
        }
        continue;
      }

      /* ================= وضع المصفوفة الهدف ================= */
      if (mode === 'array') {
        if (c === ']') {
          mode = 'root';
          depth -= 1;
          continue;
        }
        if (c === ',') continue;
        if (WS.has(c)) continue;
        if (c === '{' || c === '[') {
          collecting = true;
          collectKind = 'container';
          collectDepth = 1;
          collectBuf = c;
          collectBytes = 1;
          continue;
        }
        if (c === '"') {
          inString = true;
          escaped = false;
          strRaw = '';
          isValueString = true;
          collecting = true;
          collectKind = 'string';
          collectDepth = 0;
          collectBuf = '';
          collectBytes = 0;
          continue;
        }
        collecting = true;
        collectKind = 'primitive';
        collectDepth = 0;
        collectBuf = '';
        collectBytes = 0;
        continue;
      }

      /* ================= المستوى الجذري ================= */
      if (!inRoot) {
        if (c === '{') {
          inRoot = true;
          depth = 1;
        }
        continue;
      }

      if (awaitValue) {
        if (WS.has(c)) continue;
        awaitValue = false;
        if (lastKey === key) {
          if (c === '[' && kind === 'array') {
            mode = 'array';
            depth += 1;
            continue;
          }
          if (c === '{' && kind === 'object') {
            mode = 'object';
            depth += 1;
            expectKey = true;
            continue;
          }
        }
        if (c === '{' || c === '[') {
          // نعيد معالجة القوس داخل فرع التخطي ليُحسب ضمن العمق
          skipping = true;
          skipDepth = 0;
          i -= 1;
          continue;
        }
        if (c === '"') {
          inString = true;
          escaped = false;
          strRaw = '';
          isValueString = true;
          continue;
        }
        // قيمة ابتدائية على المستوى الجذري — تُتجاهل
        continue;
      }

      if (c === '{' || c === '[') {
        depth += 1;
        continue;
      }
      if (c === '}' || c === ']') {
        depth -= 1;
        if (depth === 0) return; // انتهى الكائن الجذري
        continue;
      }
      if (c === ':') {
        awaitValue = true;
        continue;
      }
      if (c === ',') {
        awaitValue = false;
        continue;
      }
    }
  }
  decoder.end();
}

/** هل نحن على المستوى الجذري (خارج أي حاوية متخطّاة)؟ */
function elementless(depth) {
  return depth === 1;
}

/**
 * يصدّر عناصر مصفوفة على المستوى الأعلى.
 * @param {AsyncIterable<Buffer|string>} input تدفّق البايتات
 * @param {string} key اسم المصفوفة داخل الكائن الجذري
 */
async function* streamJsonArray(input, key) {
  yield* streamTopLevel(input, key, 'array');
}

/**
 * يصدّر مدخلات كائن على المستوى الأعلى كـ { key, value }.
 * @param {AsyncIterable<Buffer|string>} input تدفّق البايتات
 * @param {string} key اسم الكائن داخل الكائن الجذري
 */
async function* streamJsonObject(input, key) {
  yield* streamTopLevel(input, key, 'object');
}

module.exports = { streamJsonArray, streamJsonObject };
