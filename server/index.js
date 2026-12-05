'use strict';
const { app } = require('./app');
const store = require('./store');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

/**
 * The database is hydrated before the first request: schema creation, content
 * cache and (on an empty database) the shipped seed. If PostgreSQL is not
 * configured or unreachable the JSON store takes over, so a database outage
 * degrades persistence instead of taking the public site down.
 */
async function start() {
  try {
    await store.ready();
  } catch (err) {
    console.error('[startup] database unavailable, continuing on the JSON store:', err.message);
  }
  const server = app.listen(PORT, HOST, () => {
    console.log(`PANCARE platform listening on http://${HOST}:${PORT} (store: ${store.backend})`);
  });

  function shutdown(signal) {
    console.log(`${signal} received, closing server`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 8000).unref();
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  return server;
}

module.exports = { start };

if (require.main === module) start();
