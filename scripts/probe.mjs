/**
 * Route probe: boots the app in-process, requests every route, and for each
 * failure records the missing EJS identifier so routes can be aligned with the
 * views in a single pass. Usage: node scripts/probe.mjs
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { app } = require('../server/app.js');

const ROUTES = [
  '/',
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
];

/* A permissive stand-in so rendering can continue past an unknown identifier. */
function universal() {
  const fn = function () {
    return u;
  };
  const u = new Proxy(fn, {
    get(_t, prop) {
      if (prop === Symbol.toPrimitive) return () => '';
      if (prop === Symbol.iterator) return function* () {};
      if (prop === 'length') return 0;
      if (prop === 'then') return undefined;
      if (prop === 'toString') return () => '';
      return u;
    },
    apply() {
      return u;
    },
  });
  return u;
}

const MISSING = new Map(); // route -> Set(names)

app.use((req, res, next) => {
  const set = MISSING.get(req.path) || new Set();
  MISSING.set(req.path, set);
  for (const name of set) res.locals[name] = universal();
  next();
});

const server = app.listen(0);
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const realFetch = async (path) => {
  const res = await fetch(base + path);
  const body = await res.text();
  return { status: res.status, body };
};

for (const route of ROUTES) {
  const names = MISSING.get(route.split('?')[0]) || new Set();
  let last = '';
  for (let i = 0; i < 25; i++) {
    const { status, body } = await realFetch(route);
    if (status < 500) {
      last = '';
      break;
    }
    const m = body.match(/([A-Za-z_$][\w$]*) is not defined/);
    if (!m) {
      last = body.slice(0, 200);
      break;
    }
    if (names.has(m[1])) {
      last = 'repeat: ' + m[1];
      break;
    }
    names.add(m[1]);
    const key = route.split('?')[0];
    if (MISSING.has(key)) MISSING.get(key).add(m[1]);
  }
  const final = await realFetch(route);
  console.log(
    `${final.status} ${route} :: missing=[${[...names].join(', ')}]${last ? ' :: ' + last.replace(/\s+/g, ' ') : ''}`,
  );
}

server.close();
