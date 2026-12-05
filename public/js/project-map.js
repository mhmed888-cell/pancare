/* PANCARE — project detail map: sites for a single project */
(function () {
  'use strict';

  var host = document.getElementById('projectMap');
  if (!host || !window.L) return;

  var raw = host.getAttribute('data-locations');
  var points = [];
  try {
    points = JSON.parse(raw || '[]');
  } catch (e) {
    points = [];
  }

  var map = L.map(host, { center: [15.4, 30.2], zoom: 5, scrollWheelZoom: false });
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; OpenStreetMap'
  }).addTo(map);

  L.geoJSON(null, { style: { color: '#0b3a5b', weight: 1, fillOpacity: 0.05 } });

  fetch('/geo/sudan-adm1.geojson')
    .then(function (r) {
      return r.json();
    })
    .then(function (json) {
      L.geoJSON(json, {
        style: { color: '#0b3a5b', weight: 1, fillColor: '#0f8f8f', fillOpacity: 0.05 }
      }).addTo(map);
    })
    .catch(function () {});

  var bounds = [];
  points.forEach(function (p) {
    if (typeof p.lat !== 'number' || typeof p.lng !== 'number') return;
    var m = L.marker([p.lat, p.lng]).addTo(map);
    m.bindPopup('<strong>' + (p.name || 'Site') + '</strong><br>' + [p.locality, p.state].filter(Boolean).join(' · '));
    bounds.push([p.lat, p.lng]);
  });

  if (bounds.length) {
    map.fitBounds(L.latLngBounds(bounds), { padding: [40, 40], maxZoom: 10 });
  }

  setTimeout(function () {
    map.invalidateSize();
  }, 200);
})();
