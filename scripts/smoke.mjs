/**
 * In-process smoke check: boots the Express app on an ephemeral port and
 * requests every public route plus the admin entry points.
 * Usage: node scripts/smoke.mjs
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { app } = require('../server/app.js');

const ROUTES = [
  '/',
  '/?lang=ar',
  '/about',
  '/sectors',
  '/projects',
  '/news',
  '/stories',
  '/gallery',
  '/partners',
  '/contact',
  '/publications',
  '/search?q=health',
  '/gis',
  '/api/sites',
  '/api/stats',
  '/geo/sudan-adm1.geojson',
  '/vendor/leaflet/leaflet.js',
  '/vendor/leaflet/leaflet.css',
  '/vendor/leaflet/images/marker-icon.png',
  '/vendor/leaflet-markercluster/leaflet.markercluster.js',
  '/admin',
  '/admin/login',
  '/healthz',
];

const server = app.listen(0, '0.0.0.0');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

let failures = 0;
for (const path of ROUTES) {
  const res = await fetch(base + path, { redirect: 'manual' });
  const body = await res.text();
  const ok = res.status < 400 || (path === '/admin' && res.status === 302);
  if (!ok) {
    failures++;
    const hint = body
      .replace(/<script[\s\S]*?<\/script>/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 260);
    console.log(`FAIL ${res.status} ${path} :: ${hint}`);
  } else {
    console.log(`ok   ${res.status} ${path}`);
  }
}

// detail routes discovered from the seeded content
const store = require('../server/store.js');
for (const [collection, prefix] of [
  ['projects', '/projects/'],
  ['albums', '/gallery/'],
  ['news', '/news/'],
]) {
  const first = (store.all(collection) || [])[0];
  if (!first) continue;
  const res = await fetch(base + prefix + first.slug);
  const body = await res.text();
  if (res.status >= 400) {
    failures++;
    const hint = body
      .replace(/<script[\s\S]*?<\/script>/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 260);
    console.log(`FAIL ${res.status} ${prefix}${first.slug} :: ${hint}`);
  } else {
    console.log(`ok   ${res.status} ${prefix}${first.slug}`);
  }
}

// every asset referenced by the seeded content must resolve (no broken media)
const assets = new Set();
for (const collection of ['images', 'albums', 'reports', 'partners']) {
  for (const row of store.all(collection) || []) {
    for (const value of [row.src, row.full, row.cover, row.file, row.logo, row.image]) {
      if (typeof value === 'string' && value.startsWith('/')) assets.add(value);
    }
  }
}
assets.add('/media/logo-mark.png');
assets.add('/img/logo-mark.png');
for (const asset of assets) {
  const res = await fetch(base + asset, { method: 'HEAD' });
  if (res.status !== 200) {
    failures++;
    console.log(`FAIL ${res.status} ${asset} :: referenced asset missing`);
  } else {
    console.log(`ok   ${res.status} ${asset}`);
  }
}

server.close();
console.log(failures ? `\n${failures} route(s) failed` : '\nall routes responded');
process.exit(failures ? 1 : 0);
