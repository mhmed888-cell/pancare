/* PANCARE — homepage coverage map (lightweight, links into the full GIS) */
(function () {
  'use strict';

  var host = document.getElementById('homeMap');
  if (!host || !window.L) return;

  var map = L.map(host, { center: [15.4, 30.2], zoom: 5, scrollWheelZoom: false, attributionControl: true });
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; OpenStreetMap'
  }).addTo(map);

  var boundaries = L.geoJSON(null, {
    style: { color: '#0b3a5b', weight: 1, fillColor: '#0f8f8f', fillOpacity: 0.06 },
    onEachFeature: function (f, layer) {
      var name = (f.properties && (f.properties.shapeName || f.properties.ADM1_EN)) || '';
      if (name) layer.bindTooltip(name, { sticky: true });
    }
  }).addTo(map);

  fetch('/geo/sudan-adm1.geojson')
    .then(function (r) {
      return r.json();
    })
    .then(function (json) {
      boundaries.addData(json);
      if (boundaries.getBounds().isValid()) map.fitBounds(boundaries.getBounds(), { padding: [12, 12] });
    })
    .catch(function () {
      /* boundaries optional on the teaser map */
    });

  fetch('/api/sites')
    .then(function (r) {
      return r.json();
    })
    .then(function (json) {
      var group = [];
      (json.sites || []).forEach(function (s) {
        if (typeof s.lat !== 'number') return;
        var m = L.circleMarker([s.lat, s.lng], {
          radius: 5,
          color: '#0f8f8f',
          weight: 1,
          fillColor: '#0f8f8f',
          fillOpacity: 0.75
        }).addTo(map);
        m.bindPopup('<strong>' + s.name + '</strong><br>' + [s.state, s.locality].filter(Boolean).join(' · ') +
          '<br><a href="/gis?focus=' + encodeURIComponent(s.id) + '">Open in GIS</a>');
        group.push([s.lat, s.lng]);
      });
      if (group.length) {
        map.fitBounds(L.latLngBounds(group), { padding: [24, 24], maxZoom: 7 });
      }
    })
    .catch(function () {
      /* teaser map degrades gracefully */
    });

  setTimeout(function () {
    map.invalidateSize();
  }, 250);
})();
