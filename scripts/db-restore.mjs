#!/usr/bin/env node
/**
 * Restores content from a backup.
 *
 *   npm run db:restore -- backups/pancare-content-<stamp>.json
 *   npm run db:restore -- backups/pancare-<stamp>.sql      (needs psql + DATABASE_URL)
 *
 * A JSON export replaces the whole content document on whichever backend is
 * active (PostgreSQL when DATABASE_URL is set, otherwise the JSON store), so the
 * same file restores into a new Supabase project or back into the local store.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: npm run db:restore -- <backup.json|backup.sql>');
    process.exit(1);
  }
  const full = path.resolve(process.cwd(), file);
  if (!fs.existsSync(full)) {
    console.error(`backup not found: ${full}`);
    process.exit(1);
  }

  if (full.endsWith('.sql')) {
    if (!process.env.DATABASE_URL) {
      console.error('Restoring a .sql dump needs DATABASE_URL and psql.');
      process.exit(1);
    }
    await run('psql', [process.env.DATABASE_URL, '-v', 'ON_ERROR_STOP=1', '-f', full], { maxBuffer: 64 * 1024 * 1024 });
    console.log(`sql dump restored: ${full}`);
    return;
  }

  const doc = JSON.parse(fs.readFileSync(full, 'utf8'));
  const store = (await import('../server/store.js')).default;
  await store.ready();
  await store.replaceDocument(doc);
  await store.audit('system', 'restore', 'document', path.basename(full));
  const counts = Object.fromEntries(
    Object.entries(doc).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])
  );
  console.log(`content restored into "${store.backend}":`, counts);
  if (store.db && store.db.close) await store.db.close();
}

main().catch((err) => {
  console.error('restore failed:', err.message);
  process.exit(1);
});
