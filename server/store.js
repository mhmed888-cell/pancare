'use strict';
/**
 * Content store with two backends:
 *
 *  - PostgreSQL (when DATABASE_URL is set): rows live in the tables created by
 *    db/schema.sql and are hydrated into an in-memory cache at boot, so reads
 *    stay synchronous for the EJS views while every write is persisted.
 *  - JSON document (fallback): data/content.json, seeded from data/seed.json.
 *    This keeps the site runnable without a database, but the file lives on the
 *    container filesystem and is lost on redeploy when no disk is attached.
 *
 * Reads are synchronous in both modes. Writes are async and must be awaited.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const FILE = path.join(DATA_DIR, 'content.json');
const SEED = path.join(ROOT, 'data', 'seed.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

const COLLECTIONS = [
  'projects', 'albums', 'images', 'news', 'reports',
  'partners', 'locations', 'users', 'messages', 'audit',
];

// Collections that go through the draft -> pending -> published review workflow.
const CONTENT_COLLECTIONS = ['projects', 'albums', 'images', 'news', 'reports', 'partners', 'locations'];

let cache = null;
let hydrated = false;

function emptyDoc() {
  const doc = { version: 1, updated_at: new Date().toISOString(), settings: {} };
  for (const c of COLLECTIONS) doc[c] = [];
  return doc;
}

function normalize(doc) {
  if (!doc || typeof doc !== 'object') doc = emptyDoc();
  for (const c of COLLECTIONS) if (!Array.isArray(doc[c])) doc[c] = [];
  if (!doc.settings || typeof doc.settings !== 'object') doc.settings = {};
  // Legacy records only carried a `published` flag; give them a review status.
  for (const c of CONTENT_COLLECTIONS) {
    for (const row of doc[c]) {
      if (!row || typeof row !== 'object') continue;
      if (!row.status) row.status = row.published === false ? 'draft' : 'published';
      row.published = row.status === 'published';
    }
  }
  return doc;
}

function load() {
  if (cache) return cache;
  if (db.enabled) {
    // The server awaits ready() before listening; this is a safety net.
    console.warn('[store] content requested before the database finished hydrating');
    cache = emptyDoc();
    return cache;
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let raw = null;
  if (fs.existsSync(FILE)) raw = fs.readFileSync(FILE, 'utf8');
  else if (fs.existsSync(SEED)) raw = fs.readFileSync(SEED, 'utf8');
  try {
    cache = normalize(raw ? JSON.parse(raw) : emptyDoc());
  } catch (err) {
    console.error('[store] content.json unreadable, falling back to seed:', err.message);
    cache = normalize(JSON.parse(fs.readFileSync(SEED, 'utf8')));
  }
  return cache;
}

/** Hydrate the cache from the active backend. Must run before the server listens. */
async function ready() {
  if (hydrated) return cache;
  if (db.enabled) {
    await db.ensureSchema();
    cache = normalize(await db.loadDocument());
    // First boot on an empty database: import the shipped seed content.
    const hasContent = CONTENT_COLLECTIONS.some((c) => (cache[c] || []).length > 0);
    if (!hasContent && fs.existsSync(SEED)) {
      const seed = normalize(JSON.parse(fs.readFileSync(SEED, 'utf8')));
      await db.replaceDocument(seed);
      cache = normalize(await db.loadDocument());
      console.log('[store] seeded the empty database from data/seed.json');
    }
    hydrated = true;
    console.log('[store] backend: PostgreSQL');
    return cache;
  }
  load();
  hydrated = true;
  console.log('[store] backend: JSON file', FILE);
  return cache;
}

function persist() {
  if (db.enabled) {
    const settings = load().settings || {};
    return Promise.all(Object.keys(settings).map((key) => db.saveSetting(key, settings[key]))).then(() => true);
  }
  const doc = load();
  doc.updated_at = new Date().toISOString();
  const tmp = FILE + '.' + process.pid + '.tmp';
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 1), 'utf8');
  fs.renameSync(tmp, FILE);
  return Promise.resolve(true);
}

function all(collection) {
  return load()[collection] || [];
}

function get(collection, id) {
  return all(collection).find((row) => row.id === id) || null;
}

function findBy(collection, field, value) {
  return all(collection).find((row) => row[field] === value) || null;
}

async function insert(collection, doc) {
  const row = { ...doc };
  row.id = row.id || crypto.randomUUID();
  row.created_at = row.created_at || new Date().toISOString();
  row.updated_at = row.created_at;
  if (db.enabled) {
    if (collection === 'users') await db.saveUser(row);
    else if (collection === 'messages') await db.saveMessage(row);
    else await db.saveContent(collection, row);
  }
  load()[collection].push(row);
  if (!db.enabled) persist();
  return row;
}

async function update(collection, id, patch) {
  const row = get(collection, id);
  if (!row) return null;
  Object.assign(row, patch, { id: row.id, updated_at: new Date().toISOString() });
  if (db.enabled) {
    if (collection === 'users') await db.saveUser(row);
    else if (collection === 'messages') await db.saveMessage(row);
    else await db.saveContent(collection, row);
  }
  if (!db.enabled) persist();
  return row;
}

async function remove(collection, id) {
  const list = load()[collection];
  const i = list.findIndex((row) => row.id === id);
  if (i === -1) return false;
  if (db.enabled) {
    if (collection === 'users') await db.deleteUser(id);
    else if (collection === 'messages') await db.deleteMessage(id);
    else await db.deleteContent(collection, id);
  }
  list.splice(i, 1);
  if (!db.enabled) persist();
  return true;
}

async function replaceDocument(doc) {
  cache = normalize(doc);
  if (db.enabled) await db.replaceDocument(cache);
  persist();
  return cache;
}

function snapshot() {
  return JSON.parse(JSON.stringify(load()));
}

async function audit(user, action, collection, item) {
  const entry = {
    id: crypto.randomUUID(),
    user: user || 'system',
    action,
    collection,
    item: item || '',
    at: new Date().toISOString(),
  };
  const list = load().audit;
  list.unshift(entry);
  if (list.length > 500) list.splice(500);
  if (db.enabled) await db.saveAudit(entry);
  else persist();
  return entry;
}

module.exports = {
  DATA_DIR,
  UPLOAD_DIR,
  COLLECTIONS,
  CONTENT_COLLECTIONS,
  backend: db.enabled ? 'postgres' : 'json',
  ready,
  load,
  persist,
  all,
  get,
  findBy,
  insert,
  update,
  remove,
  replaceDocument,
  snapshot,
  audit,
  health: db.health,
  db,
};
