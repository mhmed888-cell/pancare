'use strict';
/**
 * Content persistence across a process restart.
 *
 * Runs the real store against a temporary DATA_DIR, writes through the same
 * functions the CMS uses, then reloads the content in a *separate* Node process
 * to prove nothing is lost when the app restarts.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pancare-store-'));
process.env.DATA_DIR = tmp;

const store = require('../server/store');

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('content survives a restart and keeps its publish state', async () => {
  await store.ready();
  assert.ok(store.all('projects').length > 0, 'seed projects are loaded');

  const draft = await store.insert('projects', {
    title: { ar: 'مشروع مسودة', en: 'Draft project' },
    status: 'draft',
    published: false,
  });
  const published = await store.insert('projects', {
    title: { ar: 'مشروع منشور', en: 'Published project' },
    status: 'published',
    published: true,
  });
  await store.persist();
  await store.audit('qa@pancare.org', 'create', 'projects', published.id);

  assert.ok(fs.existsSync(path.join(tmp, 'content.json')), 'content file written');

  // Reload in a fresh process: this is what a restart does.
  const script = `
    process.env.DATA_DIR = ${JSON.stringify(tmp)};
    const s = require(${JSON.stringify(path.join(ROOT, 'server', 'store'))});
    s.ready().then(() => {
      const projects = s.all('projects');
      const found = projects.filter((p) => p.id === ${JSON.stringify(draft.id)} || p.id === ${JSON.stringify(published.id)});
      console.log(JSON.stringify({
        backend: s.backend,
        total: projects.length,
        draft: found.find((p) => p.id === ${JSON.stringify(draft.id)}),
        published: found.find((p) => p.id === ${JSON.stringify(published.id)}),
        audit: s.all('audit').filter((a) => a.item === ${JSON.stringify(published.id)}).length,
      }));
    });
  `;
  const out = execFileSync(process.execPath, ['-e', script], { cwd: ROOT, encoding: 'utf8' });
  const reloaded = JSON.parse(out.trim().split('\n').pop());

  assert.equal(reloaded.backend, 'json');
  assert.equal(reloaded.draft.status, 'draft');
  assert.equal(reloaded.draft.published, false);
  assert.equal(reloaded.published.status, 'published');
  assert.equal(reloaded.published.published, true);
  assert.equal(reloaded.audit, 1, 'audit trail survived the restart');

  // Update + delete are persisted too.
  await store.update('projects', draft.id, { status: 'published', published: true });
  await store.remove('projects', published.id);
  await store.persist();

  const afterScript = `
    process.env.DATA_DIR = ${JSON.stringify(tmp)};
    const s = require(${JSON.stringify(path.join(ROOT, 'server', 'store'))});
    s.ready().then(() => {
      const p = s.get('projects', ${JSON.stringify(draft.id)});
      console.log(JSON.stringify({ status: p && p.status, published: p && p.published, deleted: !s.get('projects', ${JSON.stringify(published.id)}) }));
    });
  `;
  const afterOut = execFileSync(process.execPath, ['-e', afterScript], { cwd: ROOT, encoding: 'utf8' });
  const after = JSON.parse(afterOut.trim().split('\n').pop());
  assert.equal(after.status, 'published', 'approval persisted');
  assert.equal(after.published, true);
  assert.equal(after.deleted, true, 'deletion persisted');
});

test('contact messages and users are stored durably', async () => {
  await store.insert('messages', { name: 'QA', email: 'qa@pancare.org', message: 'استفسار' });
  await store.insert('users', { name: 'QA Admin', email: 'admin@qa.test', role: 'admin', password_hash: 'x' });
  await store.persist();

  const script = `
    process.env.DATA_DIR = ${JSON.stringify(tmp)};
    const s = require(${JSON.stringify(path.join(ROOT, 'server', 'store'))});
    s.ready().then(() => console.log(JSON.stringify({
      messages: s.all('messages').filter((m) => m.email === 'qa@pancare.org').length,
      users: s.all('users').filter((u) => u.email === 'admin@qa.test').length,
    })));
  `;
  const out = execFileSync(process.execPath, ['-e', script], { cwd: ROOT, encoding: 'utf8' });
  const reloaded = JSON.parse(out.trim().split('\n').pop());
  assert.equal(reloaded.messages, 1);
  assert.equal(reloaded.users, 1);
});
