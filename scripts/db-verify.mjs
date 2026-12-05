#!/usr/bin/env node
/**
 * Verifies db/schema.sql against a real PostgreSQL engine, including RLS.
 *
 *  - With DATABASE_URL: runs inside a throw-away schema on that server and drops
 *    it afterwards (nothing in the live data is touched).
 *  - Without DATABASE_URL: runs on PGlite (PostgreSQL compiled to WASM), so the
 *    schema and its policies are still executed by a genuine engine.
 *
 * Exit code 0 only when every assertion passes.
 */
import fs from 'node:fs';
import path from 'node:path';

const schemaPath = path.join(process.cwd(), 'db', 'schema.sql');
const schema = fs.readFileSync(schemaPath, 'utf8');
const results = [];

function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

/** pg client for the live server, isolated in a scratch schema. */
async function pgEngine() {
  const { Client } = await import('pg');
  const client = new Client({
    connectionString: process.env.DATABASE_URL.replace(/([?&])sslmode=[^&]*/g, '$1').replace(/[?&]$/, ''),
    ssl: process.env.DATABASE_URL.includes('sslmode=require') || process.env.SUPABASE_DB_CA_CERT
      ? { ca: process.env.SUPABASE_DB_CA_CERT || undefined, rejectUnauthorized: true }
      : undefined,
  });
  await client.connect();
  await client.query('drop schema if exists pancare_verify cascade');
  await client.query('create schema pancare_verify');
  await client.query('set search_path to pancare_verify, public');
  return {
    engine: 'postgres (DATABASE_URL, scratch schema)',
    async run(sql) {
      const res = await client.query(sql);
      return Array.isArray(res) ? res[res.length - 1] : res;
    },
    async cleanup() {
      await client.query('set search_path to public');
      await client.query('drop schema if exists pancare_verify cascade');
      await client.query('drop role if exists pancare_client');
      await client.end();
    },
  };
}

/** PGlite engine: a real PostgreSQL in-process, no server required. */
async function pgliteEngine() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = await PGlite.create();
  return {
    engine: 'pglite (PostgreSQL in WASM)',
    async run(sql) {
      const res = await db.exec(sql);
      return Array.isArray(res) ? res[res.length - 1] : res;
    },
    async cleanup() {
      await db.close();
    },
  };
}

async function main() {
  const eng = process.env.DATABASE_URL ? await pgEngine() : await pgliteEngine();
  console.log(`Engine: ${eng.engine}\n`);
  try {
    // 1. Schema applies and is idempotent.
    await eng.run(schema);
    await eng.run(schema);
    check('schema.sql applies twice (idempotent)', true);

    const tables = await eng.run(
      `select tablename, rowsecurity from pg_tables where schemaname = current_schema() order by tablename`
    );
    const names = tables.rows.map((r) => r.tablename);
    const expected = ['app_sessions', 'app_settings', 'app_users', 'audit_log', 'content', 'media', 'messages'];
    check(
      'all CMS tables created',
      expected.every((t) => names.includes(t)),
      names.join(', ')
    );
    const rlsOff = tables.rows.filter((r) => !r.rowsecurity).map((r) => r.tablename);
    check('row level security enabled on every table', rlsOff.length === 0, rlsOff.join(',') || 'all enabled');

    const contentCols = await eng.run(
      `select column_name from information_schema.columns where table_schema = current_schema() and table_name = 'content'`
    );
    const colNames = contentCols.rows.map((r) => r.column_name);
    check(
      'content table matches the adapter columns (owner tracking included)',
      ['id', 'collection', 'data', 'status', 'published', 'created_by', 'created_at', 'updated_at'].every((c) => colNames.includes(c)),
      colNames.join(',')
    );

    const pol = await eng.run(
      `select count(*)::int as n from pg_policies where schemaname = current_schema()`
    );
    check('RLS policies installed', pol.rows[0].n >= 12, `${pol.rows[0].n} policies`);

    // 2. Content lifecycle: draft → published, with status promoted to columns.
    await eng.run(`
      insert into content (collection, data, status, published)
      values ('projects', '{"title":{"ar":"مشروع تجريبي","en":"Test project"}}'::jsonb, 'draft', false),
             ('news', '{"title":{"ar":"خبر منشور","en":"Published news"}}'::jsonb, 'published', true)
    `);
    const counts = await eng.run(
      `select count(*)::int as total, count(*) filter (where published)::int as public from content`
    );
    check(
      'content rows written with publish state',
      counts.rows[0].total === 2 && counts.rows[0].public === 1,
      `total=${counts.rows[0].total} published=${counts.rows[0].public}`
    );

    // 3. RLS as an unprivileged client role.
    await eng.run(`create role pancare_client nologin`);
    await eng.run(`grant usage on schema ${await currentSchema(eng)} to pancare_client`);
    await eng.run(`grant select, insert, update, delete on all tables in schema ${await currentSchema(eng)} to pancare_client`);

    await eng.run(`set role pancare_client`);
    await eng.run(`select set_config('pancare.role', 'anon', false)`);
    const anonVisible = await eng.run(`select count(*)::int as n from content`);
    check('anon sees only published content', anonVisible.rows[0].n === 1, `${anonVisible.rows[0].n} visible`);

    let anonInsertBlocked = false;
    try {
      await eng.run(`insert into content (collection, data) values ('projects', '{"x":1}'::jsonb)`);
    } catch (err) {
      anonInsertBlocked = /row-level security|violates/i.test(err.message);
    }
    check('anon cannot insert content (RLS)', anonInsertBlocked);

    const anonUsers = await eng.run(`select count(*)::int as n from app_users`);
    check('anon cannot read accounts', anonUsers.rows[0].n === 0);

    const anonSessions = await eng.run(`select count(*)::int as n from app_sessions`);
    check('anon cannot read session tokens', anonSessions.rows[0].n === 0);

    await eng.run(`select set_config('pancare.role', 'content_manager', false)`);
    const staffVisible = await eng.run(`select count(*)::int as n from content`);
    check('content manager sees drafts and published', staffVisible.rows[0].n === 2, `${staffVisible.rows[0].n} visible`);

    // Editor: may read staff content, may not update or delete it. Counts are
    // compared before/after so the assertion does not depend on rowCount.
    await eng.run(`select set_config('pancare.role', 'editor', false)`);
    await eng.run(`update content set status = 'published', published = true`);
    const editorUpdate = await eng.run(
      `select count(*) filter (where published)::int as published, count(*)::int as total from content`
    );
    check(
      'editor cannot publish or update content (RLS)',
      editorUpdate.rows[0].published === 1 && editorUpdate.rows[0].total === 2,
      `published=${editorUpdate.rows[0].published} total=${editorUpdate.rows[0].total}`
    );

    await eng.run(`delete from content`);
    const editorDelete = await eng.run(`select count(*)::int as n from content`);
    check('editor cannot delete content (RLS)', editorDelete.rows[0].n === 2, `${editorDelete.rows[0].n} rows survive`);

    // A content manager may delete: the policy permits the operation.
    await eng.run(`select set_config('pancare.role', 'content_manager', false)`);
    await eng.run(`delete from content where collection = 'news'`);
    const managerDelete = await eng.run(`select count(*)::int as n from content`);
    check('content manager can delete content', managerDelete.rows[0].n === 1, `${managerDelete.rows[0].n} rows left`);

    await eng.run(`reset role`);

    // 4. Media bytes round-trip (photographs survive without a disk).
    await eng.run(`
      insert into media (filename, mime, size_bytes, body)
      values ('pancare-test.png', 'image/png', 4, '\\x89504e47'::bytea)
    `);
    const media = await eng.run(
      `select filename, mime, octet_length(body)::int as len from media where filename = 'pancare-test.png'`
    );
    check(
      'media bytes stored and readable',
      media.rows[0] && media.rows[0].len === 4 && media.rows[0].mime === 'image/png',
      JSON.stringify(media.rows[0] || {})
    );

    // 5. Audit + contact message + session persistence.
    await eng.run(`insert into audit_log (actor, action, collection, item) values ('qa@pancare.org','create','projects','x')`);
    await eng.run(`insert into messages (data) values ('{"name":"QA"}'::jsonb)`);
    await eng.run(`
      insert into app_sessions (token, user_id, role, csrf, expires_at)
      values ('tok-qa', gen_random_uuid(), 'admin', 'csrf-qa', now() + interval '1 hour')
    `);
    const kept = await eng.run(`
      select (select count(*) from audit_log)::int as audit,
             (select count(*) from messages)::int as messages,
             (select count(*) from app_sessions where expires_at > now())::int as sessions
    `);
    check(
      'audit, contact messages and sessions persisted',
      kept.rows[0].audit === 1 && kept.rows[0].messages === 1 && kept.rows[0].sessions === 1,
      JSON.stringify(kept.rows[0])
    );
  } finally {
    await eng.cleanup();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
}

async function currentSchema(eng) {
  const res = await eng.run('select current_schema() as s');
  return res.rows[0].s;
}

main().catch((err) => {
  console.error('verification error:', err.message);
  process.exitCode = 1;
});
