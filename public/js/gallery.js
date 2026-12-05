/* PANCARE — album gallery lightbox: keyboard, swipe, zoom, metadata */
(function () {
  'use strict';

  var grid = document.getElementById('galleryGrid');
  var box = document.getElementById('lightbox');
  if (!grid || !box) return;

  var tiles = Array.prototype.slice.call(grid.querySelectorAll('.tile'));
  if (!tiles.length) return;

  var img = document.getElementById('lbImage');
  var cap = document.getElementById('lbCaption');
  var desc = document.getElementById('lbDesc');
  var meta = document.getElementById('lbMeta');
  var counter = document.getElementById('lbCounter');
  var btnClose = document.getElementById('lbClose');
  var btnPrev = document.getElementById('lbPrev');
  var btnNext = document.getElementById('lbNext');
  var current = 0;
  var lastFocus = null;
  var zoomed = false;

  var LABELS = {
    activity: box.getAttribute('data-l-activity') || 'Activity',
    location: box.getAttribute('data-l-location') || 'Location',
    date: box.getAttribute('data-l-date') || 'Date',
    sector: box.getAttribute('data-l-sector') || 'Sector',
    project: box.getAttribute('data-l-project') || 'Project'
  };

  function data(tile, key) {
    return (tile.getAttribute('data-' + key) || '').trim();
  }

  function render(i) {
    current = (i + tiles.length) % tiles.length;
    var tile = tiles[current];
    var src = data(tile, 'src');
    img.classList.remove('zoomed');
    zoomed = false;
    img.src = src;
    img.alt = data(tile, 'caption') || 'PANCARE photograph';
    cap.textContent = data(tile, 'caption');
    desc.textContent = data(tile, 'desc');
    desc.hidden = !data(tile, 'desc');

    meta.textContent = '';
    [
      ['activity', LABELS.activity],
      ['project', LABELS.project],
      ['location', LABELS.location],
      ['sector', LABELS.sector],
      ['date', LABELS.date]
    ].forEach(function (pair) {
      var value = data(tile, pair[0]);
      if (!value) return;
      var dt = document.createElement('dt');
      dt.textContent = pair[1];
      var dd = document.createElement('dd');
      dd.textContent = value;
      meta.appendChild(dt);
      meta.appendChild(dd);
    });

    counter.textContent = (current + 1) + ' / ' + tiles.length;
    // preload neighbours for instant paging
    [current + 1, current - 1].forEach(function (n) {
      var t = tiles[(n + tiles.length) % tiles.length];
      if (!t) return;
      var pre = new Image();
      pre.src = data(t, 'src');
    });
  }

  function open(i) {
    lastFocus = document.activeElement;
    render(i);
    box.hidden = false;
    box.classList.add('open');
    document.body.classList.add('lb-open');
    btnClose.focus();
  }

  function close() {
    box.hidden = true;
    box.classList.remove('open');
    document.body.classList.remove('lb-open');
    img.removeAttribute('src');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  tiles.forEach(function (tile, i) {
    tile.addEventListener('click', function () {
      open(i);
    });
  });

  btnClose.addEventListener('click', close);
  btnPrev.addEventListener('click', function () {
    render(current - 1);
  });
  btnNext.addEventListener('click', function () {
    render(current + 1);
  });

  box.addEventListener('click', function (e) {
    if (e.target === box || e.target.classList.contains('lb-stage')) close();
  });

  img.addEventListener('click', function () {
    zoomed = !zoomed;
    img.classList.toggle('zoomed', zoomed);
  });

  document.addEventListener('keydown', function (e) {
    if (box.hidden) return;
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') render(current + 1);
    else if (e.key === 'ArrowLeft') render(current - 1);
    else if (e.key === 'Tab') {
      var focusables = [btnClose, btnPrev, btnNext];
      var idx = focusables.indexOf(document.activeElement);
      e.preventDefault();
      var next = (idx + (e.shiftKey ? -1 : 1) + focusables.length) % focusables.length;
      focusables[next].focus();
    }
  });

  /* touch swipe */
  var startX = null;
  box.addEventListener('touchstart', function (e) {
    if (e.touches.length === 1) startX = e.touches[0].clientX;
  }, { passive: true });
  box.addEventListener('touchend', function (e) {
    if (startX === null) return;
    var dx = (e.changedTouches[0] || {}).clientX - startX;
    if (Math.abs(dx) > 48) render(current + (dx < 0 ? 1 : -1));
    startX = null;
  });

  /* deep link: /gallery/<album>?image=<id> */
  var params = new URLSearchParams(window.location.search);
  var wanted = params.get('image');
  if (wanted) {
    var idx = tiles.findIndex(function (t) {
      return t.getAttribute('data-id') === wanted || t.getAttribute('data-src').indexOf(wanted) !== -1;
    });
    if (idx >= 0) open(idx);
  }
})();
