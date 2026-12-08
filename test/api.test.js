import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { handle } from '../lib/api.js';
import { _resetJwksCache } from '../lib/auth.js';
import { fakeJira } from './fake-jira.js';
import { fakeClickUp } from './fake-clickup.js';

const PROJECT = 'auberginejiradashboards';
const env = { FIREBASE_PROJECT_ID: PROJECT, ALLOWED_DOMAIN: 'aubergine.co', ADMIN_EMAILS: 'antony@aubergine.co' };

function memoryKV() {
  const m = new Map();
  return {
    m,
    async get(k, type) { const v = m.get(k); return v === undefined ? null : type === 'json' ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
    async list({ prefix = '' } = {}) { return { keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
  };
}

let keys, jwk;
const b64u = (buf) => Buffer.from(buf).toString('base64url');
before(async () => {
  keys = await webcrypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  jwk = { ...(await webcrypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
});

async function idToken(claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }));
  const p = b64u(JSON.stringify({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: 'u1', iat: now, exp: now + 3600, email: 'antony@aubergine.co', email_verified: true, ...claims }));
  const sig = await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, new TextEncoder().encode(h + '.' + p));
  return `${h}.${p}.${b64u(sig)}`;
}

function deps() {
  const jira = fakeJira();
  const clickup = fakeClickUp();
  return {
    fetch: async (url, opts) => {
      if (String(url).startsWith('https://www.googleapis.com/')) return { ok: true, headers: new Headers({ 'cache-control': 'max-age=600' }), json: async () => ({ keys: [jwk] }) };
      if (String(url).startsWith('https://api.clickup.com/')) return clickup(url, opts);
      return jira(url, opts);
    },
  };
}

async function call(e, route, body, token) {
  const res = await handle(new Request(`https://hub.example/api/${route}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body || {}) }), e, deps());
  return { status: res.status, body: await res.json() };
}

test('rejects missing, foreign-domain and tampered tokens', async () => {
  _resetJwksCache();
  const e = { ...env, SPRINTHUB: memoryKV() };
  assert.equal((await call(e, 'whoami', {}, '')).status, 401);
  assert.equal((await call(e, 'whoami', {}, await idToken({ email: 'x@gmail.com' }))).status, 403);
  assert.equal((await call(e, 'whoami', {}, await idToken({ aud: 'other' }))).status, 401);
  const t = await idToken();
  const tampered = t.split('.').map((s, i) => (i === 1 ? b64u(JSON.stringify({ ...JSON.parse(Buffer.from(s, 'base64url')), email: 'evil@aubergine.co' })) : s)).join('.');
  assert.equal((await call(e, 'whoami', {}, tampered)).status, 401);
  assert.equal((await call(e, 'whoami', {}, await idToken({ exp: 1 }))).status, 401);
});

test('admin flow: connection, add project by link, report, card summary', async () => {
  _resetJwksCache();
  const kv = memoryKV();
  const e = { ...env, SPRINTHUB: kv };
  const admin = await idToken();
  const viewer = await idToken({ email: 'dev@aubergine.co' });

  assert.deepEqual((await call(e, 'whoami', {}, admin)).body, { email: 'antony@aubergine.co', isAdmin: true, canAddProjects: true });
  assert.equal((await call(e, 'addProject', { url: 'https://clockifyreports.atlassian.net/jira/software/projects/CR/boards/2' }, viewer)).status, 403);

  const noConn = await call(e, 'addProject', { url: 'https://clockifyreports.atlassian.net/jira/software/projects/CR/boards/2' }, admin);
  assert.equal(noConn.status, 412);
  assert.match(noConn.body.error, /No Jira connection/);

  const conn = await call(e, 'saveConnection', { site: 'https://clockifyreports.atlassian.net/', email: 'antony@aubergine.co', token: 'secret' }, admin);
  assert.equal(conn.status, 200);
  assert.equal(conn.body.accountName, 'Antony Francis');
  const listed = await call(e, 'listConnections', {}, admin);
  assert.equal(JSON.stringify(listed.body).includes('secret'), false, 'token must never be returned');

  const added = await call(e, 'addProject', { url: 'https://clockifyreports.atlassian.net/jira/software/projects/CR/boards/2' }, admin);
  assert.equal(added.status, 200);
  assert.equal(added.body.id, 'clockifyreports-2');
  assert.equal(added.body.name, 'Nexus Operations Portal');
  assert.equal(JSON.parse(kv.m.get('project:clockifyreports-2')).pointsField, 'customfield_10031');
  assert.equal((await call(e, 'addProject', { url: 'https://clockifyreports.atlassian.net/jira/software/projects/CR/boards/2' }, admin)).status, 409);

  const rep = await call(e, 'getReport', { projectId: 'clockifyreports-2' }, viewer);
  assert.equal(rep.status, 200);
  assert.equal(rep.body.sprint.name, 'CR Sprint 72');
  assert.ok(kv.m.has('cache:clockifyreports-2:current:4'));

  const cards = await call(e, 'listProjects', {}, viewer);
  assert.equal(cards.body.projects[0].summary.kpis.issuesTotal, 6);

  assert.equal((await call(e, 'renameProject', { projectId: 'clockifyreports-2', name: 'Nexus' }, admin)).status, 200);
  assert.equal((await call(e, 'removeProject', { projectId: 'clockifyreports-2' }, admin)).status, 200);
  assert.equal(kv.m.has('cache:clockifyreports-2:current:4'), false);
  assert.equal((await call(e, 'listProjects', {}, viewer)).body.projects.length, 0);
});

test('ANYONE_CAN_ADD_PROJECTS lets viewers add projects but not manage connections', async () => {
  _resetJwksCache();
  const kv = memoryKV();
  const e = { ...env, ANYONE_CAN_ADD_PROJECTS: 'true', SPRINTHUB: kv };
  const admin = await idToken();
  const viewer = await idToken({ email: 'senior@aubergine.co' });
  assert.deepEqual((await call(e, 'whoami', {}, viewer)).body, { email: 'senior@aubergine.co', isAdmin: false, canAddProjects: true });
  assert.equal((await call(e, 'saveConnection', { site: 'clockifyreports.atlassian.net', email: 'a@b.co', token: 't' }, viewer)).status, 403);
  await call(e, 'saveConnection', { site: 'clockifyreports.atlassian.net', email: 'a@b.co', token: 't' }, admin);
  const added = await call(e, 'addProject', { url: 'https://clockifyreports.atlassian.net/jira/software/projects/CR/boards/2' }, viewer);
  assert.equal(added.status, 200);
  assert.equal((await call(e, 'removeProject', { projectId: 'clockifyreports-2' }, viewer)).status, 403);
});

test('ClickUp: save token, add a sprint folder by link, load its report', async () => {
  _resetJwksCache();
  const kv = memoryKV();
  const e = { ...env, ANYONE_CAN_ADD_PROJECTS: 'true', SPRINTHUB: kv };
  const admin = await idToken();
  const viewer = await idToken({ email: 'senior@aubergine.co' });
  const url = 'https://app.clickup.com/9012345/v/f/90110/90100';
  assert.equal((await call(e, 'addProject', { url }, viewer)).status, 412);
  assert.equal((await call(e, 'saveClickUpConnection', { token: 'pk_test' }, viewer)).status, 403);
  const saved = await call(e, 'saveClickUpConnection', { token: 'pk_test' }, admin);
  assert.deepEqual(saved.body, { workspaces: ['Aubergine'], accountName: 'Antony Francis' });
  const conns = await call(e, 'listConnections', {}, admin);
  assert.equal(conns.body.connections[0].site, 'ClickUp · Aubergine');
  assert.equal(JSON.stringify(conns.body).includes('pk_test'), false);
  const added = await call(e, 'addProject', { url, name: 'Cubii' }, viewer);
  assert.equal(added.status, 200);
  assert.deepEqual([added.body.id, added.body.source, added.body.name], ['clickup-90110', 'clickup', 'Cubii']);
  const rep = await call(e, 'getReport', { projectId: 'clickup-90110' }, viewer);
  assert.equal(rep.status, 200);
  assert.equal(rep.body.source, 'clickup');
  assert.ok(rep.body.sprint.name.startsWith('Sprint'));
});

test('Jira Kanban board: accepted on add, served as a Kanban flow report', async () => {
  _resetJwksCache();
  const kv = memoryKV();
  const e = { ...env, SPRINTHUB: kv };
  const admin = await idToken();
  await call(e, 'saveConnection', { site: 'clockifyreports.atlassian.net', email: 'a@b.co', token: 't' }, admin);
  const added = await call(e, 'addProject', { url: 'https://clockifyreports.atlassian.net/jira/software/projects/CUB/boards/5' }, admin);
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(JSON.parse(kv.m.get('project:clockifyreports-5')).boardType, 'kanban');
  const rep = await call(e, 'getReport', { projectId: 'clockifyreports-5', weeks: 4 }, admin);
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  assert.equal(rep.body.mode, 'kanban');
  assert.equal(rep.body.source, 'jira');
  assert.equal(rep.body.kpis.wip, 1);
  assert.equal(rep.body.aging[0].key, 'CUB-2');
  assert.equal(rep.body.issues.find((i) => i.key === 'CUB-1').epic, 'Payments');
  assert.equal(rep.body.issues[0].url, 'https://clockifyreports.atlassian.net/browse/CUB-2');
});
