'use strict';
/**
 * PostgreSQL adapter. Active when DATABASE_URL is set (Supabase or any
 * PostgreSQL 13+ with the schema in db/schema.sql). When it is absent the
 * platform keeps working on the JSON store, so the site never depends on the
 * database to boot.
 *
 * The server connects with a privileged role; RLS in db/schema.sql protects
 * direct access through Supabase anon/authenticated keys or psql.
 */
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const ROOT = path.join(__dirname, '..');
const SCHEMA_FILE = path.join(ROOT, 'db', 'schema.sql');
const CONNECTION = process.env.DATABASE_URL || '';
const enabled = Boolean(CONNECTION);

let pool = null;
let schemaReady = null;

/** Build pool options: local sockets need no TLS, remote hosts verify the CA. */
function poolOptions() {
  const url = new URL(CONNECTION);
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  const options = { connectionString: CONNECTION, max: 5, idleTimeoutMillis: 30000 };
  if (local) return options;

  const ca = process.env.SUPABASE_DB_CA_CERT || '';
  // node-postgres reads sslmode from the URL and conflicts with an explicit ssl
  // object, so the parameter is removed from the in-memory copy only.
  url.searchParams.delete('sslmode');
  options.connectionString = url.toString();
  options.ssl = ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: false };
  if (!ca) {
    console.warn('[db] SUPABASE_DB_CA_CERT is not set; TLS certificate verification is relaxed for this connection.');
  }
  return options;
}

function getPool() {
  if (!enabled) return null;
  if (!pool) pool = new Pool(poolOptions());
  return pool;
}

function query(text, params) {
  return getPool().query(text, params);
}

/** Create tables, indexes and RLS policies. Idempotent. */
function ensureSchema() {
  if (!enabled) return Promise.resolve(false);
  if (!schemaReady) {
    schemaReady = (async () => {
      const sql = fs.readFileSync(SCHEMA_FILE, 'utf8');
      await query(sql);
      return true;
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

/** Load the whole content document from PostgreSQL into the store cache. */
async function loadDocument() {
  await ensureSchema();
  const doc = { version: 2, updated_at: new Date().toISOString(), settings: {} };

  const content = await query('select id, collection, data, status, published, created_by, created_at, updated_at from content order by created_at');
  for (const row of content.rows) {
    if (!doc[row.collection]) doc[row.collection] = [];
    doc[row.collection].push({
      ...row.data,
      id: row.id,
      status: row.status,
      published: row.published,
      created_by: row.created_by || null,
      created_at: row.created_at.toISOString(),
      updated_at: row.updated_at.toISOString(),
    });
  }

  const users = await query('select id, email, name, role, password_hash, active, created_at, updated_at from app_users order by created_at');
  doc.users = users.rows.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    password_hash: u.password_hash,
    active: u.active,
    created_at: u.created_at.toISOString(),
    updated_at: u.updated_at.toISOString(),
  }));

  const messages = await query('select id, data, read, created_at from messages order by created_at desc');
  doc.messages = messages.rows.map((m) => ({ ...m.data, id: m.id, read: m.read, created_at: m.created_at.toISOString() }));

  const audit = await query('select id, actor, action, collection, item, at from audit_log order by at desc limit 500');
  doc.audit = audit.rows.map((a) => ({
    id: a.id, user: a.actor, action: a.action, collection: a.collection, item: a.item, at: a.at.toISOString(),
  }));

  const settings = await query('select key, value from app_settings');
  for (const row of settings.rows) doc.settings[row.key] = row.value;

  return doc;
}

const CONTENT_COLLECTIONS = ['projects', 'albums', 'images', 'news', 'reports', 'partners', 'locations'];

/** Insert or update one content row, promoting status/published to columns. */
async function saveContent(collection, row) {
  await ensureSchema();
  const { id, status, published, created_by, created_at, updated_at, ...data } = row;
  await query(
    `insert into content (id, collection, data, status, published, created_by, created_at, updated_at)
     values ($1, $2, $3::jsonb, $4, $5, $6, coalesce($7, now()), now())
     on conflict (id) do update
       set data = $3::jsonb, status = $4, published = $5,
           created_by = coalesce(content.created_by, $6), updated_at = now()`,
    [id, collection, JSON.stringify(data), status || 'draft', Boolean(published), created_by || null, created_at || null]
  );
}

async function deleteContent(collection, id) {
  await ensureSchema();
  await query('delete from content where id = $1 and collection = $2', [id, collection]);
}

async function saveUser(user) {
  await ensureSchema();
  await query(
    `insert into app_users (id, email, name, role, password_hash, active, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, coalesce($7, now()), now())
     on conflict (id) do update
       set email = $2, name = $3, role = $4, password_hash = $5, active = $6, updated_at = now()`,
    [user.id, String(user.email).toLowerCase(), user.name || '', user.role || 'viewer', user.password_hash, user.active !== false, user.created_at || null]
  );
}

async function deleteUser(id) {
  await ensureSchema();
  await query('delete from app_users where id = $1', [id]);
}

async function saveMessage(message) {
  await ensureSchema();
  const { id, read, created_at, ...data } = message;
  await query(
    `insert into messages (id, data, read, created_at) values ($1, $2::jsonb, $3, coalesce($4, now()))
     on conflict (id) do update set data = $2::jsonb, read = $3`,
    [id, JSON.stringify(data), Boolean(read), created_at || null]
  );
}

async function deleteMessage(id) {
  await ensureSchema();
  await query('delete from messages where id = $1', [id]);
}

async function saveAudit(entry) {
  await ensureSchema();
  await query(
    'insert into audit_log (actor, action, collection, item, at) values ($1, $2, $3, $4, coalesce($5, now()))',
    [entry.user || 'system', entry.action, entry.collection || null, entry.item || null, entry.at || null]
  );
  await query(`delete from audit_log where id in (
    select id from audit_log order by at desc offset 500
  )`);
}

async function saveSetting(key, value) {
  await ensureSchema();
  await query(
    `insert into app_settings (key, value, updated_at) values ($1, $2::jsonb, now())
     on conflict (key) do update set value = $2::jsonb, updated_at = now()`,
    [key, JSON.stringify(value || {})]
  );
}

/** Replace the whole content document (used by the CMS import). */
async function replaceDocument(doc) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('begin');
    await client.query('delete from content');
    for (const collection of CONTENT_COLLECTIONS) {
      for (const row of doc[collection] || []) {
        const { id, status, published, created_by, created_at, updated_at, ...data } = row;
        await client.query(
          `insert into content (id, collection, data, status, published, created_by, created_at, updated_at)
           values ($1, $2, $3::jsonb, $4, $5, $6, coalesce($7, now()), now())`,
          [id, collection, JSON.stringify(data), status || 'draft', Boolean(published), created_by || null, created_at || null]
        );
      }
    }
    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

/* ------------------------------------------------------------------- media */

async function saveMedia(file) {
  await ensureSchema();
  await query(
    `insert into media (filename, mime, size_bytes, body, uploaded_by)
     values ($1, $2, $3, $4, $5)
     on conflict (filename) do update set body = $4, mime = $2, size_bytes = $3`,
    [file.filename, file.mime, file.size, file.body, file.uploadedBy || null]
  );
}

async function getMedia(filename) {
  await ensureSchema();
  const res = await query('select filename, mime, size_bytes, body, created_at from media where filename = $1', [filename]);
  return res.rows[0] || null;
}

async function listMedia() {
  await ensureSchema();
  const res = await query('select filename, mime, size_bytes, created_at from media order by created_at desc limit 500');
  return res.rows;
}

async function deleteMedia(filename) {
  await ensureSchema();
  await query('delete from media where filename = $1', [filename]);
}

/* ---------------------------------------------------------------- sessions */

async function saveSession(token, session) {
  await ensureSchema();
  await query(
    `insert into app_sessions (token, user_id, role, csrf, expires_at)
     values ($1, $2, $3, $4, to_timestamp($5 / 1000.0))
     on conflict (token) do update set csrf = $4, expires_at = to_timestamp($5 / 1000.0)`,
    [token, session.userId, session.role, session.csrf, session.expires]
  );
}

async function loadSession(token) {
  await ensureSchema();
  const res = await query(
    'select token, user_id, role, csrf, expires_at from app_sessions where token = $1 and expires_at > now()',
    [token]
  );
  const row = res.rows[0];
  if (!row) return null;
  return { userId: row.user_id, role: row.role, csrf: row.csrf, expires: new Date(row.expires_at).getTime() };
}

async function deleteSession(token) {
  await ensureSchema();
  await query('delete from app_sessions where token = $1', [token]);
}

async function pruneSessions() {
  await ensureSchema();
  await query('delete from app_sessions where expires_at < now()');
}

/* ------------------------------------------------------------------ health */

async function health() {
  if (!enabled) return { enabled: false, ok: false, reason: 'DATABASE_URL not configured' };
  try {
    const started = Date.now();
    const res = await query('select current_database() as db, (select count(*) from content) as content_rows');
    return {
      enabled: true,
      ok: true,
      database: res.rows[0].db,
      content_rows: Number(res.rows[0].content_rows),
      latency_ms: Date.now() - started,
      postgis: await hasPostgis(),
    };
  } catch (err) {
    return { enabled: true, ok: false, reason: err.message };
  }
}

async function hasPostgis() {
  try {
    const res = await query("select 1 from pg_extension where extname = 'postgis'");
    return res.rowCount > 0;
  } catch (err) {
    return false;
  }
}

async function close() {
  if (pool) await pool.end();
  pool = null;
  schemaReady = null;
}

module.exports = {
  enabled,
  query,
  ensureSchema,
  loadDocument,
  saveContent,
  deleteContent,
  saveUser,
  deleteUser,
  saveMessage,
  deleteMessage,
  saveAudit,
  saveSetting,
  replaceDocument,
  saveMedia,
  getMedia,
  listMedia,
  deleteMedia,
  saveSession,
  loadSession,
  deleteSession,
  pruneSessions,
  health,
  hasPostgis,
  close,
};
