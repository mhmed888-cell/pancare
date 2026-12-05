'use strict';
/**
 * End-to-end CMS workflow over HTTP.
 *
 * Proves the requirement "adding/editing/deleting projects, news and images is
 * persisted and appears on the public site according to its publishing state":
 *
 *   1. bootstrap the first super admin (real scrypt account + session cookie)
 *   2. create a project submitted for review  -> NOT visible publicly
 *   3. approve it as content manager          -> visible publicly
 *   4. upload an image through the CMS        -> served back as a real file
 *   5. delete the project                     -> gone from the public site
 *
 * Runs against a temporary DATA_DIR so the real content is never touched.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pancare-cms-'));
process.env.DATA_DIR = DATA_DIR;

const { app } = require('../server/app.js');
const store = require('../server/store.js');

const EMAIL = 'admin@pancare.test';
const PASSWORD = 'test-password-123';

let server;
let base;
let cookie = '';

function form(fields) {
  return new URLSearchParams(fields).toString();
}

async function post(path, body, headers = {}) {
  return fetch(base + path, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie, ...headers },
    body: typeof body === 'string' ? body : form(body),
  });
}

async function get(path) {
  return fetch(base + path, { redirect: 'manual', headers: { cookie } });
}

/** CSRF token is rendered into every admin form; read it like a browser does. */
async function csrf() {
  const res = await get('/admin/projects');
  assert.equal(res.status, 200, 'admin page must be reachable once signed in');
  const html = await res.text();
  const match = html.match(/name="csrf" value="([^"]+)"/);
  assert.ok(match, 'admin page must expose a CSRF token');
  return match[1];
}

test.before(async () => {
  await store.ready();
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  if (server) server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('CMS creates, reviews, publishes and deletes content through HTTP', async () => {
  // 1 — bootstrap the first administrator
  const setup = await post('/admin/setup', {
    name: 'PANCARE Admin',
    email: EMAIL,
    password: PASSWORD,
    confirm: PASSWORD,
  });
  assert.equal(setup.status, 302, 'setup should sign the first admin in');
  const cookies = setup.headers.getSetCookie ? setup.headers.getSetCookie() : [];
  cookie = (cookies.find((c) => c.startsWith('pc_sid=')) || '').split(';')[0];
  assert.ok(cookie.startsWith('pc_sid='), 'a session cookie must be issued');
  assert.equal(store.findBy('users', 'email', EMAIL).role, 'super_admin');

  // 2 — an editor submits a project for review: it must stay off the public site
  const token = await csrf();
  const created = await post('/admin/projects', {
    csrf: token,
    title_en: 'HTTP Workflow Test Project',
    title_ar: 'مشروع اختبار دورة النشر',
    slug: 'http-workflow-test',
    donor: 'Test Donor',
    status: 'pending',
    sectors: 'health',
    states: 'Sennar',
  });
  assert.equal(created.status, 302, 'create should redirect back to the list');

  const row = store.findBy('projects', 'slug', 'http-workflow-test');
  assert.ok(row, 'the project must be persisted');
  assert.equal(row.status, 'pending');

  const draftPage = await get('/projects/http-workflow-test');
  assert.equal(draftPage.status, 404, 'a project pending review must not be public');
  const listBefore = await (await get('/projects')).text();
  assert.ok(!listBefore.includes('HTTP Workflow Test Project'), 'draft must not be listed publicly');

  // 3 — a content manager approves it: now it is public
  const approve = await post(`/admin/review/projects/${row.id}/approve`, { csrf: token });
  assert.equal(approve.status, 302);
  assert.equal(store.get('projects', row.id).status, 'published');

  const livePage = await get('/projects/http-workflow-test');
  assert.equal(livePage.status, 200, 'an approved project must be public');
  assert.ok((await livePage.text()).includes('HTTP Workflow Test Project'));
  const listAfter = await (await get('/projects')).text();
  assert.ok(listAfter.includes('HTTP Workflow Test Project'), 'published project must be listed');

  // 4 — media upload is stored and served back
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
    'base64'
  );
  const uploadBody = new FormData();
  uploadBody.append('csrf', token);
  uploadBody.append('file', new Blob([png], { type: 'image/png' }), 'test-pixel.png');
  const upload = await fetch(base + '/admin/upload', {
    method: 'POST',
    headers: { cookie },
    body: uploadBody,
  });
  assert.equal(upload.status, 200, 'upload must succeed for an authenticated editor');
  const { url } = await upload.json();
  assert.match(url, /^\/uploads\/.+\.png$/);
  const served = await fetch(base + url);
  assert.equal(served.status, 200, 'the uploaded image must be served');
  assert.equal((await served.arrayBuffer()).byteLength, png.length);

  // 5 — delete removes it from the public site
  const removed = await post(`/admin/projects/${row.id}/delete`, { csrf: token });
  assert.equal(removed.status, 302);
  assert.equal(store.get('projects', row.id), null);
  assert.equal((await get('/projects/http-workflow-test')).status, 404);
  const listFinal = await (await get('/projects')).text();
  assert.ok(!listFinal.includes('HTTP Workflow Test Project'), 'deleted project must disappear');
});

test('anonymous visitors cannot write content or read the CMS', async () => {
  const create = await fetch(base + '/admin/projects', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ title_en: 'Injected', title_ar: 'محقون' }),
  });
  assert.ok(create.status === 302 || create.status === 403, 'anonymous create must be refused');
  assert.equal(store.findBy('projects', 'title_en', 'Injected'), null);

  const admin = await fetch(base + '/admin', { redirect: 'manual' });
  assert.equal(admin.status, 302, 'the CMS must redirect anonymous visitors to login');
  assert.match(admin.headers.get('location') || '', /login/);
});
