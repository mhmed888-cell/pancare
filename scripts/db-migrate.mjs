#!/usr/bin/env node
/**
 * Applies db/schema.sql (and db/postgis.sql with --postgis) to DATABASE_URL,
 * then hydrates the seed content on a fresh database.
 *
 *   DATABASE_URL=postgres://... npm run db:migrate
 *   DATABASE_URL=postgres://... npm run db:migrate -- --postgis
 */
import fs from 'node:fs';
import path from 'node:path';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. Point it at your PostgreSQL/Supabase database, then re-run.');
  process.exit(1);
}

const withPostgis = process.argv.includes('--postgis');

function clientOptions() {
  const needsTls = /sslmode=require|supabase\.(co|com)/.test(url) || process.env.SUPABASE_DB_CA_CERT;
  const connectionString = url.replace(/([?&])sslmode=[^&]*/g, '$1').replace(/[?&]$/, '');
  return {
    connectionString,
    ssl: needsTls ? { ca: process.env.SUPABASE_DB_CA_CERT || undefined, rejectUnauthorized: true } : undefined,
  };
}

async function main() {
  const { Client } = await import('pg');
  const client = new Client(clientOptions());
  await client.connect();
  try {
    const schema = fs.readFileSync(path.join(process.cwd(), 'db', 'schema.sql'), 'utf8');
    await client.query(schema);
    console.log('schema.sql applied');

    if (withPostgis) {
      const postgis = fs.readFileSync(path.join(process.cwd(), 'db', 'postgis.sql'), 'utf8');
      try {
        await client.query(postgis);
        console.log('postgis.sql applied');
      } catch (err) {
        console.warn('PostGIS step skipped:', err.message);
      }
    }

    const { rows } = await client.query('select count(*)::int as n from content');
    console.log(`content rows: ${rows[0].n}`);
  } finally {
    await client.end();
  }

  // Seeding goes through the application store so the normalisation rules apply.
  const store = (await import('../server/store.js')).default;
  await store.ready();
  console.log(`store ready on backend "${store.backend}" with ${store.all('projects').length} projects`);
  if (store.db && store.db.close) await store.db.close();
}

main().catch((err) => {
  console.error('migration failed:', err.message);
  process.exit(1);
});
