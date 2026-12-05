'use strict';
/**
 * Role and ownership permission matrix over real HTTP.
 *
 * Proves the staging prerequisites:
 *   - a user cannot edit or delete a record their role does not allow
 *   - an editor cannot publish, and cannot submit for review, another user's draft
 *   - a content manager can review and publish
 *   - deleting a project detaches the rows that referenced it (no dangling relations)
 *
 * Runs against a temporary DATA_DIR; no database, no network, no production data.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pancare-perm-'));
process.env.DATA_DIR = DATA_DIR;

const { app } = require('../server/app.js');
const store = require('../server/store.js');

const ROOT_EMAIL = 'root@pancare.test';
const ROOT_PASS = 'root-password-123';
const PASS = 'user-password-123';

let server;
let base;

function form(fields) {
  return new URLSearchParams(fields).toString();
}

async function post(pathname, body, cookie) {
  return fetch(base + pathname, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...(cookie ? { cookie } : {}),
    },
    body: form(body),
  });
}

async function get(pathname, cookie) {
  return fetch(base + pathname, { headers: cookie ? { cookie } : {}, redirect: 'manual' });
}

function cookieFrom(res) {
  return (res.headers.getSetCookie() || []).map((c) => c.split(';')[0]).join('; ');
}

async function csrfFor(cookie, page = '/admin') {
  const html = await (await get(page, cookie)).text();
  const m = html.match(/name="csrf" value="([^"]+)"/);
  assert.ok(m, 'admin page must expose a CSRF token');
  return m[1];
}

async function login(email, password) {
  const res = await post('/admin/login', { email, password });
  assert.equal(res.status, 302, `login for ${email}`);
  return cookieFrom(res);
}

async function createUser(rootCookie, name, email, role) {
  const csrf = await csrfFor(rootCookie, '/admin/users');
  const res = await post('/admin/users', { csrf, name, email, role, password: PASS, active: 'on' }, rootCookie);
  assert.equal(res.status, 302, `create user ${email}`);
  return login(email, PASS);
}

async function createProject(cookie, title, status) {
  const csrf = await csrfFor(cookie, '/admin/projects');
  const res = await post('/admin/projects', {
    csrf, title_en: title, title_ar: title, status, sector: 'health', state: 'Khartoum',
  }, cookie);
  assert.equal(res.status, 302, 'create project redirects to the list');
  const row = store.all('projects').find((p) => p.title_en === title);
  assert.ok(row, 'project was stored');
  return row;
}

test.before(async () => {
  await store.ready();
  server = app.listen(0, '0.0.0.0');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://localhost:${server.address().port}`;
  const boot = await post('/admin/setup', {
    name: 'Root', email: ROOT_EMAIL, password: ROOT_PASS, confirm: ROOT_PASS,
  });
  assert.equal(boot.status, 302, 'first super admin bootstraps');
});

test.after(() => {
  if (server) server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('viewers cannot create, edit or delete content', async () => {
  const root = await login(ROOT_EMAIL, ROOT_PASS);
  const viewer = await createUser(root, 'Viewer', 'viewer@pancare.test', 'viewer');
  const manager = await createUser(root, 'Manager', 'manager@pancare.test', 'content_manager');

  const project = await createProject(manager, 'Viewer target', 'published');
  const viewerCsrf = await csrfFor(viewer, '/admin/projects');

  const created = await post('/admin/projects', { csrf: viewerCsrf, title_en: 'Nope', title_ar: 'لا' }, viewer);
  assert.equal(created.status, 403, 'viewer cannot create');
  assert.ok(!store.all('projects').some((p) => p.title_en === 'Nope'));

  const edited = await post(`/admin/projects/${project.id}`, { csrf: viewerCsrf, title_en: 'Hijacked', title_ar: 'x' }, viewer);
  assert.equal(edited.status, 403, 'viewer cannot edit');
  assert.equal(store.get('projects', project.id).title_en, 'Viewer target');

  const deleted = await post(`/admin/projects/${project.id}/delete`, { csrf: viewerCsrf }, viewer);
  assert.equal(deleted.status, 403, 'viewer cannot delete');
  assert.ok(store.get('projects', project.id), 'record survives the refused delete');
});

test('an editor cannot delete content or publish a draft', async () => {
  const root = await login(ROOT_EMAIL, ROOT_PASS);
  const manager = await createUser(root, 'Manager Two', 'manager2@pancare.test', 'content_manager');
  const editor = await createUser(root, 'Editor', 'editor@pancare.test', 'editor');

  const project = await createProject(manager, 'Manager draft', 'draft');
  const editorCsrf = await csrfFor(editor, '/admin/projects');

  const deleted = await post(`/admin/projects/${project.id}/delete`, { csrf: editorCsrf }, editor);
  assert.equal(deleted.status, 403, 'editor cannot delete');
  assert.ok(store.get('projects', project.id), 'record survives');

  const approve = await post(`/admin/review/projects/${project.id}/approve`, { csrf: editorCsrf }, editor);
  assert.equal(approve.status, 403, 'editor cannot approve');
  assert.equal(store.get('projects', project.id).status, 'draft', 'draft stays unpublished');

  // Even a forged publish status in the edit form must not publish.
  const forged = await post(`/admin/projects/${project.id}`, {
    csrf: editorCsrf, title_en: 'Manager draft', title_ar: 'Manager draft', status: 'published',
  }, editor);
  assert.equal(forged.status, 302);
  assert.notEqual(store.get('projects', project.id).status, 'published', 'editor edit cannot publish');
});

test("an editor cannot submit another user's draft for review", async () => {
  const root = await login(ROOT_EMAIL, ROOT_PASS);
  const manager = await createUser(root, 'Owner', 'owner@pancare.test', 'content_manager');
  const editor = await createUser(root, 'Editor Two', 'editor2@pancare.test', 'editor');

  const project = await createProject(manager, 'Owned by manager', 'draft');
  assert.equal(store.get('projects', project.id).created_by, 'owner@pancare.test', 'ownership is recorded');

  const editorCsrf = await csrfFor(editor, '/admin/projects');
  const submitted = await post(`/admin/projects/${project.id}`, {
    csrf: editorCsrf, title_en: 'Owned by manager', title_ar: 'Owned by manager', status: 'pending',
  }, editor);
  assert.equal(submitted.status, 403, "editor cannot submit someone else's draft");
  assert.equal(store.get('projects', project.id).status, 'draft', 'status unchanged');

  // The owner may submit their own draft for review.
  const ownerCsrf = await csrfFor(manager, '/admin/projects');
  const own = await post(`/admin/projects/${project.id}`, {
    csrf: ownerCsrf, title_en: 'Owned by manager', title_ar: 'Owned by manager', status: 'pending',
  }, manager);
  assert.equal(own.status, 302, 'owner can submit for review');
  assert.equal(store.get('projects', project.id).status, 'pending');

  // A content manager publishes it.
  const managerCsrf = await csrfFor(manager, '/admin/review');
  const approved = await post(`/admin/review/projects/${project.id}/approve`, { csrf: managerCsrf }, manager);
  assert.equal(approved.status, 302);
  assert.equal(store.get('projects', project.id).status, 'published');
  const publicPage = await get(`/projects/${store.get('projects', project.id).slug}`);
  assert.equal(publicPage.status, 200, 'published project is public');
});

test('deleting a project detaches the rows that referenced it', async () => {
  const root = await login(ROOT_EMAIL, ROOT_PASS);
  const manager = await createUser(root, 'Manager Three', 'manager3@pancare.test', 'content_manager');
  const project = await createProject(manager, 'Doomed project', 'published');

  const csrf = await csrfFor(manager, '/admin/images');
  const upload = await post('/admin/images', {
    csrf, title_en: 'Site photo', title_ar: 'صورة', project: project.slug, src: '/img/logo-mark.png',
  }, manager);
  assert.equal(upload.status, 302);
  const image = store.all('images').find((i) => i.title_en === 'Site photo');
  assert.equal(image.project, project.slug, 'image references the project slug');

  const delCsrf = await csrfFor(manager, '/admin/projects');
  const deleted = await post(`/admin/projects/${project.id}/delete`, { csrf: delCsrf }, manager);
  assert.equal(deleted.status, 302);
  assert.equal(store.get('projects', project.id), null, 'project removed');
  const orphan = store.get('images', image.id);
  assert.equal(orphan.project, '', 'reference detached instead of dangling');
  assert.ok(orphan.title_en === 'Site photo', 'child row itself is kept');
});
