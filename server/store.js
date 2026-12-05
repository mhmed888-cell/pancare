'use strict';
/**
 * Content store: a single JSON document persisted atomically on the server.
 * Seed content ships with the repository (data/seed.json); CMS edits are written
 * to data/content.json. On hosting plans without a persistent disk the runtime
 * file is recreated from the seed on redeploy, which is why the CMS exposes a
 * full JSON export/import.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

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

function persist() {
  const doc = load();
  doc.updated_at = new Date().toISOString();
  const tmp = FILE + '.' + process.pid + '.tmp';
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 1), 'utf8');
  fs.renameSync(tmp, FILE);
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

function insert(collection, doc) {
  const row = { ...doc };
  row.id = row.id || crypto.randomUUID();
  row.created_at = row.created_at || new Date().toISOString();
  row.updated_at = row.created_at;
  load()[collection].push(row);
  persist();
  return row;
}

function update(collection, id, patch) {
  const row = get(collection, id);
  if (!row) return null;
  Object.assign(row, patch, { id: row.id, updated_at: new Date().toISOString() });
  persist();
  return row;
}

function remove(collection, id) {
  const list = load()[collection];
  const i = list.findIndex((row) => row.id === id);
  if (i === -1) return false;
  list.splice(i, 1);
  persist();
  return true;
}

function replaceDocument(doc) {
  cache = normalize(doc);
  persist();
  return cache;
}

function snapshot() {
  return JSON.parse(JSON.stringify(load()));
}

function audit(user, action, collection, item) {
  const list = load().audit;
  list.push({
    id: crypto.randomUUID(),
    user: user || 'system',
    action,
    collection,
    item: item || '',
    at: new Date().toISOString(),
  });
  if (list.length > 500) list.splice(0, list.length - 500);
  persist();
}

module.exports = {
  DATA_DIR,
  UPLOAD_DIR,
  COLLECTIONS,
  CONTENT_COLLECTIONS,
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
};
