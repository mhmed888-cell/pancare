/* PANCARE — shared UI behaviour: navigation, filters, uploads, small helpers */
(function () {
  'use strict';

  var d = document;

  /* ---------------------------------------------------------- mobile nav */
  var toggle = d.getElementById('navToggle');
  var nav = d.getElementById('siteNav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      d.body.classList.toggle('nav-open', open);
    });
    nav.addEventListener('click', function (e) {
      if (e.target.closest('a') && window.matchMedia('(max-width: 900px)').matches) {
        nav.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
        d.body.classList.remove('nav-open');
      }
    });
  }

  /* --------------------------------------------------- submenu on mobile */
  d.querySelectorAll('[data-submenu]').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      var li = btn.closest('.has-sub');
      if (!li) return;
      var open = li.classList.toggle('sub-open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  });

  /* --------------------------------------------------- language memory */
  d.querySelectorAll('[data-lang-link]').forEach(function (a) {
    a.addEventListener('click', function () {
      try {
        localStorage.setItem('pancare.lang', a.getAttribute('data-lang-link'));
      } catch (err) {
        /* storage disabled — server cookie still applies */
      }
    });
  });

  /* ------------------------------------------- admin table quick filter */
  d.querySelectorAll('[data-table-filter]').forEach(function (input) {
    var table = d.querySelector(input.getAttribute('data-table-filter'));
    if (!table) return;
    input.addEventListener('input', function () {
      var q = input.value.trim().toLowerCase();
      table.querySelectorAll('tbody tr').forEach(function (tr) {
        tr.hidden = q !== '' && tr.textContent.toLowerCase().indexOf(q) === -1;
      });
    });
  });

  /* ------------------------------------------------ copy-to-clipboard */
  d.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-copy]');
    if (!btn) return;
    var text = btn.getAttribute('data-copy');
    var done = function () {
      var old = btn.textContent;
      btn.textContent = btn.getAttribute('data-copied') || 'Copied';
      setTimeout(function () {
        btn.textContent = old;
      }, 1800);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () {
        window.prompt('', text);
      });
    } else {
      window.prompt('', text);
    }
  });

  /* ------------------------------------------------ destructive confirm */
  d.addEventListener('submit', function (e) {
    var form = e.target;
    if (form.matches('[data-confirm]')) {
      var msg = form.getAttribute('data-confirm') || 'Are you sure?';
      if (!window.confirm(msg)) e.preventDefault();
    }
  });

  /* ---------------------------------------------- file upload preview */
  d.querySelectorAll('[data-upload]').forEach(function (input) {
    var targetSel = input.getAttribute('data-upload');
    input.addEventListener('change', function () {
      var field = d.querySelector(targetSel);
      if (!field) return;
      var file = input.files && input.files[0];
      if (!file) return;
      var hint = input.parentNode.querySelector('.upload-hint');
      if (hint) hint.textContent = file.name + ' · ' + Math.round(file.size / 1024) + ' KB';
      var form = new FormData();
      form.append('file', file);
      var token = d.querySelector('input[name="_csrf"]');
      if (token) form.append('_csrf', token.value);
      field.disabled = true;
      fetch('/admin/api/upload', { method: 'POST', body: form, credentials: 'same-origin' })
        .then(function (r) {
          return r.json().then(function (j) {
            return { ok: r.ok, body: j };
          });
        })
        .then(function (res) {
          field.disabled = false;
          if (res.ok && res.body.url) {
            field.value = res.body.url;
            if (hint) hint.textContent = 'Uploaded: ' + res.body.url;
          } else if (hint) {
            hint.textContent = 'Upload failed: ' + ((res.body && res.body.error) || 'unknown error');
          }
        })
        .catch(function () {
          field.disabled = false;
          if (hint) hint.textContent = 'Upload failed (network error)';
        });
    });
  });

  /* ------------------------------------------------- lazy image fallback */
  d.querySelectorAll('img[loading="lazy"]').forEach(function (img) {
    img.addEventListener('error', function () {
      img.classList.add('img-broken');
      img.alt = img.alt || 'Image unavailable';
    });
  });

  /* ------------------------------------------------ auto-dismiss alerts */
  d.querySelectorAll('.flash').forEach(function (el) {
    setTimeout(function () {
      el.classList.add('flash-out');
    }, 5200);
  });
})();

/* Admin list filter: narrow the table rows as the user types. */
(function () {
  var input = document.getElementById('admFilter');
  var table = document.getElementById('admTable');
  if (!input || !table) return;
  var rows = Array.prototype.slice.call(table.querySelectorAll('tbody tr'));
  input.addEventListener('input', function () {
    var q = input.value.trim().toLowerCase();
    rows.forEach(function (tr) {
      tr.hidden = q !== '' && tr.textContent.toLowerCase().indexOf(q) === -1;
    });
  });
})();
