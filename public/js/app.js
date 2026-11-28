/* Matjar — سكربت الواجهة */
(function () {
  'use strict';

  /* ---------- الوضع الليلي / النهاري ---------- */
  var root = document.documentElement;
  var stored = null;
  try { stored = localStorage.getItem('matjar-theme'); } catch (e) { stored = null; }
  if (stored) {
    root.setAttribute('data-theme', stored);
  } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
    root.setAttribute('data-theme', 'light');
  }

  var themeBtn = document.getElementById('themeToggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('matjar-theme', next); } catch (e) {}
    });
  }

  /* ---------- قائمة الجوال ---------- */
  var navBtn = document.getElementById('navToggle');
  var nav = document.getElementById('mainNav');
  if (navBtn && nav) {
    navBtn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      navBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  /* ---------- قائمة المستخدم ---------- */
  var userBtn = document.getElementById('userMenuBtn');
  var dropdown = document.getElementById('userDropdown');
  if (userBtn && dropdown) {
    userBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var hidden = dropdown.hasAttribute('hidden');
      if (hidden) dropdown.removeAttribute('hidden');
      else dropdown.setAttribute('hidden', '');
      userBtn.setAttribute('aria-expanded', hidden ? 'true' : 'false');
    });
    document.addEventListener('click', function () {
      dropdown.setAttribute('hidden', '');
      userBtn.setAttribute('aria-expanded', 'false');
    });
  }

  /* ---------- المفضلة (بدون إعادة تحميل) ---------- */
  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (!form.classList || !form.classList.contains('fav-form')) return;
    e.preventDefault();
    var btn = form.querySelector('.fav-btn');
    var body = new FormData(form);
    fetch(form.action, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: body,
      credentials: 'same-origin',
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || typeof data.favorite !== 'boolean') return;
        if (btn) {
          var icon = btn.querySelector('.fav-icon');
          var text = btn.querySelector('.fav-text');
          if (icon) icon.textContent = data.favorite ? '★' : '☆';
          if (text) {
            text.textContent = data.favorite
              ? (document.documentElement.lang === 'ar' ? 'أُضيف إلى مكتبتك' : 'Added to library')
              : (document.documentElement.lang === 'ar' ? 'مكتبتي' : 'My library');
          }
          btn.style.color = data.favorite ? 'var(--warn)' : '';
        }
      })
      .catch(function () {
        form.submit();
      });
  });

  /* ---------- نسخ الرابط ---------- */
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-copy]');
    if (!btn) return;
    e.preventDefault();
    var text = btn.getAttribute('data-copy') || window.location.href;
    var done = function () {
      var old = btn.textContent;
      btn.textContent = document.documentElement.lang === 'ar' ? 'تم النسخ ✓' : 'Copied ✓';
      setTimeout(function () { btn.textContent = old; }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () {});
    } else {
      var ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (err) {}
      document.body.removeChild(ta);
    }
  });

  /* ---------- تأكيد الحذف ---------- */
  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (form.dataset && form.dataset.confirm) {
      if (!window.confirm(form.dataset.confirm)) e.preventDefault();
    }
  });

  /* ---------- إرسال تلقائي لعناصر الاستعلام ---------- */
  document.addEventListener('change', function (e) {
    var el = e.target;
    if (el.tagName === 'SELECT' && el.closest('.filter-sort')) {
      var f = el.closest('form');
      if (f) f.submit();
    }
  });
})();
