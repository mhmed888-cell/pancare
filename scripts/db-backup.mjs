#!/usr/bin/env node
/**
 * Backs up the CMS content.
 *
 *   npm run db:backup                 # JSON export of every collection
 *   npm run db:backup -- --sql        # plus a pg_dump snapshot when available
 *
 * The JSON export works with both backends, so a backup can be restored into a
 * fresh PostgreSQL/Supabase project or back into the JSON store.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function main() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(process.cwd(), 'backups');
  fs.mkdirSync(dir, { recursive: true });

  const store = (await import('../server/store.js')).default;
  await store.ready();
  const doc = store.snapshot();
  const counts = Object.fromEntries(
    Object.entries(doc).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])
  );

  const jsonPath = path.join(dir, `pancare-content-${stamp}.json`);
  fs.writeFileSync(jsonPath, JSON.stringify(doc, null, 2));
  console.log(`content export: ${jsonPath}`);
  console.log('rows:', counts, `(backend: ${store.backend})`);

  if (process.argv.includes('--sql') && process.env.DATABASE_URL) {
    const sqlPath = path.join(dir, `pancare-${stamp}.sql`);
    try {
      const { stdout } = await run('pg_dump', ['--no-owner', '--no-privileges', '-f', sqlPath, process.env.DATABASE_URL]);
      if (stdout) console.log(stdout.trim());
      console.log(`sql dump: ${sqlPath}`);
    } catch (err) {
      console.warn('pg_dump not available, JSON export only:', err.message);
    }
  }

  if (store.db && store.db.close) await store.db.close();
}

main().catch((err) => {
  console.error('backup failed:', err.message);
  process.exit(1);
});
