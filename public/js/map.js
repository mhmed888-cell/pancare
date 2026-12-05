/* PANCARE — interactive GIS map: boundaries, sites, layers, search, measure */
(function () {
  'use strict';

  var host = document.getElementById('gisMap');
  var dataEl = document.getElementById('gisData');
  if (!host || !dataEl || !window.L) return;

  var DATA = JSON.parse(dataEl.textContent || '{}');
  var LABELS = DATA.labels || {};
  var TYPE_LABELS = DATA.typeLabels || {};
  function lbl(key, fallback) {
    return LABELS[key] !== undefined && LABELS[key] !== '' ? LABELS[key] : fallback;
  }
  var sites = DATA.sites || [];
  var localities = DATA.localities || [];
  var map = L.map(host, {
    center: [15.4, 30.2],
    zoom: 6,
    minZoom: 4,
    maxZoom: 18,
    zoomControl: true,
    worldCopyJump: true
  });

  /* ------------------------------------------------------------- basemaps */
  var osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
  });
  var satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 18,
    attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics'
  });
  var labels = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}{r}.png', {
    maxZoom: 19,
    attribution: '&copy; CARTO'
  });
  osm.addTo(map);
  labels.addTo(map);

  L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

  var legend = L.control({ position: 'bottomright' });
  legend.onAdd = function () {
    var div = L.DomUtil.create('div', 'map-legend');
    div.innerHTML =
      '<strong>' + esc(lbl('legend_sites', 'Sites')) + '</strong>' +
      '<span><i class="lg lg-site"></i>' + esc(lbl('legend_project', 'Project site')) + '</span>' +
      '<span><i class="lg lg-office"></i>' + esc(lbl('legend_office', 'State office')) + '</span>' +
      '<span><i class="lg lg-health"></i>' + esc(lbl('legend_health', 'Health facility')) + '</span>' +
      '<span><i class="lg lg-boundary"></i>' + esc(lbl('legend_boundary', 'Administrative boundary')) + '</span>';
    return div;
  };
  legend.addTo(map);

  /* ------------------------------------------------------------ boundaries */
  var stateLayer = L.geoJSON(null, {
    style: function () {
      return { color: '#0b3a5b', weight: 1.4, fillOpacity: 0.04, fillColor: '#0f8f8f' };
    },
    onEachFeature: function (feature, layer) {
      var p = feature.properties || {};
      var name = p.shapeName || p.ADM1_EN || p.name || '';
      layer.bindTooltip(name, { sticky: true });
      layer.on('click', function () {
        var inState = sites.filter(function (s) {
          return s.state === name;
        });
        showDetail({
          title: name,
          subtitle: lbl('state_adm1', 'State · ADM1'),
          rows: [
            [lbl('legend_project', 'Project sites'), inState.length],
            [lbl('localities_presence', 'Localities with presence'), unique(inState.map(function (s) { return s.locality; })).length]
          ],
          list: inState.slice(0, 8).map(function (s) {
            return { name: s.name, meta: s.type + ' · ' + (s.locality || '') };
          })
        });
        map.fitBounds(layer.getBounds(), { padding: [24, 24] });
      });
    }
  });

  var localityLayer = L.geoJSON(null, {
    style: function () {
      return { color: '#0f8f8f', weight: 0.7, fillOpacity: 0.02, dashArray: '3 3' };
    },
    onEachFeature: function (feature, layer) {
      var p = feature.properties || {};
      var name = p.shapeName || p.ADM2_EN || p.name || '';
      layer.bindTooltip(name, { sticky: true });
    }
  });

  function loadGeo(layer, url) {
    fetch(url, { credentials: 'same-origin' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (json) {
        layer.addData(json);
      })
      .catch(function () {
        var note = document.querySelector('.map-note-float');
        if (note) note.textContent = lbl('boundary_unavailable', 'Administrative boundaries are temporarily unavailable. Site data remains accurate.');
      });
  }

  stateLayer.addTo(map);
  loadGeo(stateLayer, DATA.statesGeo || '/geo/sudan-adm1.geojson');
  loadGeo(localityLayer, DATA.localitiesGeo || '/geo/sudan-adm2.geojson');

  /* --------------------------------------------------------------- markers */
  function icon(type) {
    var cls = type === 'state_office' ? 'office' : type === 'health_facility' ? 'health' : 'site';
    return L.divIcon({ className: 'pm', html: '<span class="pm-dot pm-' + cls + '"></span>', iconSize: [16, 16], iconAnchor: [8, 8] });
  }

  var cluster = typeof L.markerClusterGroup === 'function'
    ? L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 46 })
    : L.layerGroup();

  var markerIndex = {};
  sites.forEach(function (s) {
    if (typeof s.lat !== 'number' || typeof s.lng !== 'number') return;
    var m = L.marker([s.lat, s.lng], { icon: icon(s.type), title: s.name, keyboard: true });
    m.bindTooltip(s.name, { direction: 'top', offset: [0, -6] });
    m.on('click', function () {
      showDetail(siteDetail(s));
    });
    markerIndex[s.id] = m;
    cluster.addLayer(m);
  });
  cluster.addTo(map);

  /* ------------------------------------------------------------- detail UI */
  var detail = document.getElementById('gisDetail');
  var detailBody = document.getElementById('gisDetailBody');
  var closeBtn = document.getElementById('gisDetailClose');

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function unique(list) {
    return list.filter(function (v, i) {
      return v && list.indexOf(v) === i;
    });
  }

  function showDetail(d) {
    if (!detail || !detailBody) return;
    var html = '<h3>' + esc(d.title) + '</h3>';
    if (d.subtitle) html += '<p class="muted small">' + esc(d.subtitle) + '</p>';
    if (d.rows && d.rows.length) {
      html += '<dl class="kv-list kv-tight">';
      d.rows.forEach(function (r) {
        html += '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>';
      });
      html += '</dl>';
    }
    if (d.body) html += '<p>' + esc(d.body) + '</p>';
    if (d.link) html += '<p><a class="btn btn-sm" href="' + esc(d.link) + '">Open project</a></p>';
    if (d.list && d.list.length) {
      html += '<ul class="detail-list">';
      d.list.forEach(function (i) {
        html += '<li><strong>' + esc(i.name) + '</strong><span>' + esc(i.meta || '') + '</span></li>';
      });
      html += '</ul>';
    }
    detailBody.innerHTML = html;
    detail.hidden = false;
  }

  function siteDetail(s) {
    return {
      title: s.name,
      subtitle: (TYPE_LABELS[s.type] || (s.type || '').replace(/_/g, ' ')) + ' · ' + (s.state || ''),
      rows: [
        [lbl('locality', 'Locality'), s.locality || '—'],
        [lbl('sector', 'Sector'), s.sector || '—'],
        [lbl('project', 'Project'), s.project_title || '—'],
        [lbl('coordinates', 'Coordinates'), (s.lat).toFixed(4) + ', ' + (s.lng).toFixed(4)],
        [lbl('updated', 'Last updated'), s.updated || '—']
      ],
      body: s.notes || '',
      link: s.project_slug ? '/projects/' + s.project_slug : null
    };
  }

  if (closeBtn) {
    closeBtn.addEventListener('click', function () {
      detail.hidden = true;
    });
  }

  /* --------------------------------------------------------------- filters */
  var sectorSel = document.getElementById('gisSector');
  var stateSel = document.getElementById('gisState');
  var typeSel = document.getElementById('gisType');
  var resetBtn = document.getElementById('gisReset');
  var countEl = document.getElementById('gisCount');

  function activeFilters() {
    return {
      sector: sectorSel ? sectorSel.value : '',
      state: stateSel ? stateSel.value : '',
      type: typeSel ? typeSel.value : '',
      project: DATA.projectFilter || ''
    };
  }

  function matches(s, f) {
    if (f.sector && s.sector_slug !== f.sector && s.sector !== f.sector) return false;
    if (f.state && s.state !== f.state) return false;
    if (f.type && s.type !== f.type) return false;
    if (f.project && s.project_id !== f.project) return false;
    return true;
  }

  function applyFilters() {
    var f = activeFilters();
    var visible = [];
    cluster.clearLayers();
    sites.forEach(function (s) {
      if (typeof s.lat !== 'number' || typeof s.lng !== 'number') return;
      if (!matches(s, f)) return;
      visible.push(s);
      cluster.addLayer(markerIndex[s.id]);
    });
    if (countEl) countEl.textContent = visible.length + ' of ' + sites.length + ' mapped sites';
    renderAnalytics(visible);
  }

  /* ------------------------------------------------------------- analytics */
  var analyticsEl = document.getElementById('gisAnalytics');
  function renderAnalytics(list) {
    if (!analyticsEl) return;
    var byState = {};
    list.forEach(function (s) {
      var key = s.state || lbl('unspecified', 'Unspecified');
      byState[key] = (byState[key] || 0) + 1;
    });
    var entries = Object.keys(byState).map(function (k) {
      return [k, byState[k]];
    }).sort(function (a, b) {
      return b[1] - a[1];
    }).slice(0, 6);
    var max = entries.length ? entries[0][1] : 1;
    analyticsEl.innerHTML = entries.map(function (e) {
      return '<li><span>' + esc(e[0]) + '</span><b>' + e[1] + '</b>' +
        '<i style="width:' + Math.round((e[1] / max) * 100) + '%"></i></li>';
    }).join('');
  }

  [sectorSel, stateSel, typeSel].forEach(function (el) {
    if (el) el.addEventListener('change', applyFilters);
  });
  if (resetBtn) {
    resetBtn.addEventListener('click', function () {
      if (sectorSel) sectorSel.value = '';
      if (stateSel) stateSel.value = '';
      if (typeSel) typeSel.value = '';
      applyFilters();
      map.setView([15.4, 30.2], 6);
    });
  }

  /* ---------------------------------------------------------- layer toggles */
  document.querySelectorAll('[data-layer]').forEach(function (input) {
    input.addEventListener('change', function () {
      var key = input.getAttribute('data-layer');
      var on = input.checked;
      if (key === 'states') {
        on ? stateLayer.addTo(map) : map.removeLayer(stateLayer);
      } else if (key === 'localities') {
        on ? localityLayer.addTo(map) : map.removeLayer(localityLayer);
      } else if (key === 'sites' || key === 'projects') {
        on ? cluster.addTo(map) : map.removeLayer(cluster);
      } else if (key === 'base') {
        if (on) {
          map.removeLayer(osm);
          satellite.addTo(map);
        } else {
          map.removeLayer(satellite);
          osm.addTo(map);
        }
      } else if (key === 'labels') {
        on ? labels.addTo(map) : map.removeLayer(labels);
      }
    });
  });

  /* ----------------------------------------------------------- search */
  var searchInput = document.getElementById('gisSearch');
  var resultsEl = document.getElementById('gisSearchResults');
  if (searchInput && resultsEl) {
    var index = sites.map(function (s) {
      return {
        id: s.id,
        label: s.name,
        hay: [s.name, s.state, s.locality, s.sector, s.project_title, s.type].join(' ').toLowerCase(),
        site: s
      };
    }).concat(localities.map(function (l) {
      return {
        id: 'loc-' + l.name,
        label: l.name,
        hay: [l.name, l.state, 'locality'].join(' ').toLowerCase(),
        locality: l
      };
    }));

    var run = function () {
      var q = searchInput.value.trim().toLowerCase();
      resultsEl.innerHTML = '';
      if (q.length < 2) {
        resultsEl.hidden = true;
        return;
      }
      var hits = index.filter(function (i) {
        return i.hay.indexOf(q) !== -1;
      }).slice(0, 8);
      if (!hits.length) {
        resultsEl.hidden = false;
        resultsEl.innerHTML = '<li class="empty">No matching location in the mapped dataset.</li>';
        return;
      }
      resultsEl.hidden = false;
      hits.forEach(function (h) {
        var li = document.createElement('li');
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.innerHTML = '<strong>' + esc(h.label) + '</strong><span>' +
          esc(h.site ? [h.site.state, h.site.locality].filter(Boolean).join(' · ') : lbl('locality', 'Locality') + ' · ' + h.locality.state) + '</span>';
        btn.addEventListener('click', function () {
          resultsEl.hidden = true;
          if (h.site) {
            map.setView([h.site.lat, h.site.lng], 11);
            showDetail(siteDetail(h.site));
          } else {
            var target = sites.filter(function (s) {
              return s.locality === h.locality.name;
            });
            if (target.length) {
              map.fitBounds(L.latLngBounds(target.map(function (s) {
                return [s.lat, s.lng];
              })), { padding: [40, 40], maxZoom: 11 });
            } else {
              map.setView([h.locality.lat, h.locality.lng], 10);
            }
            showDetail({
              title: h.locality.name,
              subtitle: lbl('locality', 'Locality') + ' · ' + h.locality.state,
              rows: [[lbl('mapped_sites', 'Mapped sites'), target.length]]
            });
          }
        });
        li.appendChild(btn);
        resultsEl.appendChild(li);
      });
    };
    searchInput.addEventListener('input', run);
    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var first = resultsEl.querySelector('button');
        if (first) first.click();
      }
      if (e.key === 'Escape') resultsEl.hidden = true;
    });
  }

  /* ------------------------------------------------------------- measure */
  var measureBtn = document.getElementById('toolMeasure');
  var hint = document.getElementById('toolHint');
  var measuring = false;
  var points = [];
  var measureLine = null;

  function setHint(text) {
    if (!hint) return;
    hint.textContent = text || '';
    hint.hidden = !text;
  }

  if (measureBtn) {
    measureBtn.addEventListener('click', function () {
      measuring = !measuring;
      measureBtn.setAttribute('aria-pressed', measuring ? 'true' : 'false');
      measureBtn.classList.toggle('on', measuring);
      map.getContainer().style.cursor = measuring ? 'crosshair' : '';
      if (!measuring) {
        setHint('');
        if (measureLine) {
          map.removeLayer(measureLine);
          measureLine = null;
        }
        points = [];
      } else {
        setHint(lbl('measure_start', 'Click two or more points on the map to measure distance.'));
      }
    });
  }

  map.on('click', function (e) {
    if (!measuring) return;
    points.push(e.latlng);
    if (measureLine) map.removeLayer(measureLine);
    measureLine = L.polyline(points, { color: '#c2410c', weight: 3, dashArray: '6 6' }).addTo(map);
    var total = 0;
    for (var i = 1; i < points.length; i++) total += points[i - 1].distanceTo(points[i]);
    setHint(points.length < 2 ? lbl('measure_more', 'Add another point…') : lbl('measure_result', 'Distance') + ': ' + (total / 1000).toFixed(2) + ' km');
  });

  /* ------------------------------------------------------------ fullscreen */
  var fullBtn = document.getElementById('toolFull');
  if (fullBtn) {
    fullBtn.addEventListener('click', function () {
      var shell = document.querySelector('.gis-shell');
      if (!document.fullscreenElement) {
        (shell || host).requestFullscreen && (shell || host).requestFullscreen();
      } else if (document.exitFullscreen) {
        document.exitFullscreen();
      }
      setTimeout(function () {
        map.invalidateSize();
      }, 320);
    });
  }

  /* ------------------------------------------------------------- geolocate */
  var locateBtn = document.getElementById('toolLocate');
  if (locateBtn) {
    locateBtn.addEventListener('click', function () {
      if (!navigator.geolocation) {
        setHint(lbl('geo_unsupported', 'Geolocation is not available in this browser.'));
        return;
      }
      setHint(lbl('locating', 'Locating…'));
      navigator.geolocation.getCurrentPosition(function (pos) {
        var ll = [pos.coords.latitude, pos.coords.longitude];
        L.circleMarker(ll, { radius: 7, color: '#0f8f8f', fillColor: '#0f8f8f', fillOpacity: 0.9 })
          .addTo(map)
          .bindPopup(lbl('my_location', 'Your location'))
          .openPopup();
        map.setView(ll, 9);
        setHint('');
      }, function () {
        setHint(lbl('geo_denied', 'Location permission was denied or unavailable.'));
      }, { enableHighAccuracy: true, timeout: 9000 });
    });
  }

  /* --------------------------------------------------- deep links / focus */
  applyFilters();
  var focus = DATA.focus;
  if (focus && markerIndex[focus]) {
    var s = sites.filter(function (x) {
      return x.id === focus;
    })[0];
    if (s) {
      map.setView([s.lat, s.lng], 10);
      showDetail(siteDetail(s));
    }
  } else if (DATA.projectFilter) {
    var list = sites.filter(function (s) {
      return s.project_id === DATA.projectFilter;
    });
    if (list.length) {
      map.fitBounds(L.latLngBounds(list.map(function (s) {
        return [s.lat, s.lng];
      })), { padding: [50, 50], maxZoom: 9 });
    }
  }

  setTimeout(function () {
    map.invalidateSize();
  }, 200);
})();
