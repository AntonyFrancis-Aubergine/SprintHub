// Sprint Hub API. Runs as a Cloudflare Pages Function; storage is a KV namespace (env.SPRINTHUB).
// Every route needs a Firebase ID token from an @ALLOWED_DOMAIN Google account.
import { verifyIdToken, AuthError } from './auth.js';
import { parseJiraUrl } from './url.js';
import { jiraClient } from './jira.js';
import { gatherRaw, buildReport } from './report.js';
import { parseClickUpUrl, clickupClient, resolveClickUp, gatherClickUp, gatherClickUpKanban } from './clickup.js';
import { buildKanbanReport } from './kanban.js';
import { gatherJiraKanban } from './jirakanban.js';

const ACTIVE_TTL = 10 * 60; // seconds: active sprint cache
const CLOSED_TTL = 24 * 60 * 60; // closed sprints barely change

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function handle(request, env, deps = {}) {
  const fetchImpl = deps.fetch || ((...a) => fetch(...a));
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/?/, '');
  if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405);

  try {
    const user = await who(request, env, fetchImpl, deps.now);
    const data = await request.json().catch(() => ({}));
    const kv = env.SPRINTHUB;
    if (!kv) throw new HttpError(500, 'KV namespace SPRINTHUB is not bound. See README.');
    const ctx = { env, kv, user, fetchImpl, data };
    const fn = routes[route];
    if (!fn) throw new HttpError(404, 'Unknown API route.');
    return json(await fn(ctx));
  } catch (e) {
    const status = e.status && e.status >= 400 && e.status < 600 ? (e.status === 401 && !(e instanceof AuthError) ? 502 : e.status) : 500;
    if (status >= 500) console.error(e);
    return json({ error: e.message || 'Something went wrong.' }, status);
  }
}

async function who(request, env, fetchImpl, now) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const p = await verifyIdToken(token, env.FIREBASE_PROJECT_ID, { fetchImpl, now });
  const email = String(p.email || '').toLowerCase();
  const domain = String(env.ALLOWED_DOMAIN || 'aubergine.co').toLowerCase();
  if (!p.email_verified || !email.endsWith('@' + domain)) throw new HttpError(403, `Only @${domain} accounts can use Sprint Hub.`);
  const admins = String(env.ADMIN_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  const isAdmin = admins.includes(email);
  // ANYONE_CAN_ADD_PROJECTS=true lets every signed-in @domain user add and rename projects.
  // Jira connections (API tokens) and removing projects stay admin-only.
  const canAddProjects = isAdmin || String(env.ANYONE_CAN_ADD_PROJECTS || '').toLowerCase() === 'true';
  return { email, isAdmin, canAddProjects };
}

const requireAdmin = (ctx) => {
  if (!ctx.user.isAdmin) throw new HttpError(403, 'Only Sprint Hub admins can do this.');
};
const requireEditor = (ctx) => {
  if (!ctx.user.canAddProjects) throw new HttpError(403, 'Ask a Sprint Hub admin to add this project.');
};

async function clientFor(ctx, site) {
  const conn = await ctx.kv.get(`conn:${site}`, 'json');
  if (!conn) throw new HttpError(412, `No Jira connection for ${site} yet. A Sprint Hub admin needs to add one in Settings.`);
  return jiraClient({ site, email: conn.email, token: conn.token, fetchImpl: ctx.fetchImpl });
}

async function clickupFor(ctx, teamId) {
  let conn = teamId ? await ctx.kv.get(`conn:clickup:${teamId}`, 'json') : null;
  if (!conn) {
    const page = await ctx.kv.list({ prefix: 'conn:clickup:' });
    if (page.keys[0] && !teamId) conn = await ctx.kv.get(page.keys[0].name, 'json');
  }
  if (!conn) throw new HttpError(412, `No ClickUp connection${teamId ? ` for workspace ${teamId}` : ''} yet. A Sprint Hub admin needs to add a ClickUp API token in Settings.`);
  return clickupClient({ token: conn.token, fetchImpl: ctx.fetchImpl });
}

async function getProject(ctx, id) {
  const p = await ctx.kv.get(`project:${id}`, 'json');
  if (!p) throw new HttpError(404, 'Project not found.');
  return p;
}

async function listProjectDocs(kv) {
  const out = [];
  let cursor;
  do {
    const page = await kv.list({ prefix: 'project:', cursor });
    for (const k of page.keys) {
      const p = await kv.get(k.name, 'json');
      if (p) out.push(p);
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function reportFor(ctx, project, sprintId, force, weeks = 4) {
  weeks = [1, 2, 4, 8, 12].includes(Number(weeks)) ? Number(weeks) : 4;
  const key = `cache:${project.id}:${sprintId || 'current'}:${weeks}`;
  if (!force) {
    const cached = await ctx.kv.get(key, 'json');
    if (cached) return cached;
  }
  let report;
  if (project.source === 'clickup') {
    const cu = await clickupFor(ctx, project.teamId);
    const raw = await gatherClickUp(cu, project, sprintId);
    if (raw.kanban) {
      const data = await gatherClickUpKanban(cu, project, { lookbackWeeks: Math.max(12, weeks * 2) });
      report = buildKanbanReport(pub(project), data, { weeks });
    } else {
      report = buildReport({ ...project, pointsField: raw.pointsField }, raw);
    }
  } else if (project.boardType === 'kanban') {
    const jira = await clientFor(ctx, project.site);
    const data = await gatherJiraKanban(jira, project, { lookbackWeeks: Math.max(12, weeks * 2) });
    report = buildKanbanReport(pub(project), data, { weeks });
  } else {
    const jira = await clientFor(ctx, project.site);
    const raw = await gatherRaw(jira, project, sprintId);
    report = buildReport(project, raw);
  }
  const ttl = report?.mode !== 'kanban' && report?.sprint?.state === 'closed' ? CLOSED_TTL : ACTIVE_TTL;
  await ctx.kv.put(key, JSON.stringify(report), { expirationTtl: ttl });
  return report;
}

const pub = (p) => ({ id: p.id, name: p.name, source: p.source || 'jira', site: p.site, projectKey: p.projectKey, boardId: p.boardId, boardName: p.boardName, boardUrl: p.boardUrl });

const routes = {
  whoami: async (ctx) => ctx.user,

  listProjects: async (ctx) => {
    const projects = await listProjectDocs(ctx.kv);
    const cards = await Promise.all(projects.map(async (p) => {
      try {
        const r = await reportFor(ctx, p, null, false);
        return { ...pub(p), mode: r.mode || 'sprint', summary: r.empty ? null : { sprint: r.sprint || null, period: r.period || null, kpis: r.kpis, generatedAt: r.generatedAt } };
      } catch (e) {
        return { ...pub(p), error: e.message };
      }
    }));
    return { projects: cards };
  },

  getReport: async (ctx) => {
    const { projectId, sprintId, refresh, weeks } = ctx.data;
    const project = await getProject(ctx, projectId);
    return reportFor(ctx, project, sprintId ? Number(sprintId) : null, !!refresh, weeks);
  },

  addProject: async (ctx) => {
    requireEditor(ctx);
    let cuParsed;
    try {
      cuParsed = parseClickUpUrl(ctx.data.url);
    } catch (e) {
      throw new HttpError(400, e.message);
    }
    if (cuParsed) return addClickUpProject(ctx, cuParsed);
    let parsed;
    try {
      parsed = parseJiraUrl(ctx.data.url);
    } catch (e) {
      throw new HttpError(400, e.message);
    }
    const jira = await clientFor(ctx, parsed.site);
    let boardId = parsed.boardId;
    if (!boardId) {
      const boards = await jira.boardsForProject(parsed.projectKey);
      const scrum = boards.find((b) => b.type === 'scrum') || boards[0];
      if (!scrum) throw new HttpError(404, `No board found for project ${parsed.projectKey}.`);
      boardId = scrum.id;
    }
    const board = await jira.board(boardId);
    if (board.type !== 'scrum' && board.type !== 'kanban') throw new HttpError(400, `"${board.name}" is a ${board.type} board. Sprint Hub supports scrum and Kanban boards.`);
    const config = await jira.boardConfig(boardId);
    const est = config.estimation?.type === 'field' ? config.estimation.field?.fieldId : null;
    const projectKey = parsed.projectKey || board.location?.projectKey || null;
    let projectName = board.location?.projectName || board.name;
    if (projectKey && !board.location?.projectName) {
      try { projectName = (await jira.project(projectKey)).name; } catch { /* keep board name */ }
    }
    const id = `${parsed.site.split('.')[0]}-${boardId}`;
    const existing = await ctx.kv.get(`project:${id}`, 'json');
    if (existing) throw new HttpError(409, `${existing.name} is already on Sprint Hub.`);
    const doc = {
      id,
      name: String(ctx.data.name || '').trim() || projectName,
      site: parsed.site,
      projectKey,
      boardId,
      boardName: board.name,
      boardType: board.type,
      boardUrl: `https://${parsed.site}/jira/software/${projectKey ? `projects/${projectKey}/` : ''}boards/${boardId}`,
      pointsField: est && est !== 'timeoriginalestimate' ? est : null,
      addedBy: ctx.user.email,
      addedAt: new Date().toISOString(),
    };
    await ctx.kv.put(`project:${id}`, JSON.stringify(doc));
    return pub(doc);
  },

  removeProject: async (ctx) => {
    requireAdmin(ctx);
    const id = String(ctx.data.projectId || '');
    await ctx.kv.delete(`project:${id}`);
    const page = await ctx.kv.list({ prefix: `cache:${id}:` });
    await Promise.all(page.keys.map((k) => ctx.kv.delete(k.name)));
    return { ok: true };
  },

  renameProject: async (ctx) => {
    requireEditor(ctx);
    const name = String(ctx.data.name || '').trim();
    if (!name) throw new HttpError(400, 'Name cannot be empty.');
    const p = await getProject(ctx, ctx.data.projectId);
    await ctx.kv.put(`project:${p.id}`, JSON.stringify({ ...p, name }));
    return { ok: true };
  },

  listConnections: async (ctx) => {
    requireAdmin(ctx);
    const page = await ctx.kv.list({ prefix: 'conn:' });
    const conns = await Promise.all(page.keys.map(async (k) => {
      const c = await ctx.kv.get(k.name, 'json');
      const isCu = k.name.startsWith('conn:clickup:');
      // Never send tokens to the browser.
      return {
        id: k.name.slice(5),
        source: isCu ? 'clickup' : 'jira',
        site: isCu ? `ClickUp · ${c?.teamName || k.name.slice(13)}` : k.name.slice(5),
        email: c?.email || '',
        accountName: c?.accountName || '',
        addedBy: c?.addedBy || '',
      };
    }));
    return { connections: conns };
  },

  saveClickUpConnection: async (ctx) => {
    requireAdmin(ctx);
    const token = String(ctx.data.token || '').trim();
    if (!token) throw new HttpError(400, 'Paste your ClickUp personal API token (starts with pk_).');
    const cu = clickupClient({ token, fetchImpl: ctx.fetchImpl });
    let user, teams;
    try {
      [user, teams] = await Promise.all([cu.user(), cu.teams()]);
    } catch (e) {
      throw new HttpError(400, e.message);
    }
    const list = teams.teams || [];
    if (!list.length) throw new HttpError(400, 'That token cannot see any ClickUp workspace.');
    for (const t of list) {
      await ctx.kv.put(`conn:clickup:${t.id}`, JSON.stringify({ token, email: user.user?.email || '', accountName: user.user?.username || '', teamName: t.name, addedBy: ctx.user.email, updatedAt: new Date().toISOString() }));
    }
    return { workspaces: list.map((t) => t.name), accountName: user.user?.username || '' };
  },

  saveConnection: async (ctx) => {
    requireAdmin(ctx);
    let { site, email, token } = ctx.data;
    site = String(site || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    email = String(email || '').trim();
    token = String(token || '').trim();
    if (!/^[a-z0-9-]+\.atlassian\.net$/.test(site)) throw new HttpError(400, 'Site must look like yourteam.atlassian.net');
    if (!email || !token) throw new HttpError(400, 'Email and API token are both required.');
    let me;
    try {
      me = await jiraClient({ site, email, token, fetchImpl: ctx.fetchImpl }).myself();
    } catch (e) {
      throw new HttpError(400, e.message);
    }
    await ctx.kv.put(`conn:${site}`, JSON.stringify({ email, token, accountName: me.displayName || '', addedBy: ctx.user.email, updatedAt: new Date().toISOString() }));
    return { site, email, accountName: me.displayName || '' };
  },

  removeConnection: async (ctx) => {
    requireAdmin(ctx);
    await ctx.kv.delete(`conn:${String(ctx.data.id || ctx.data.site || '')}`);
    return { ok: true };
  },
};

async function addClickUpProject(ctx, parsed) {
  const cu = await clickupFor(ctx, parsed.teamId);
  let target;
  try {
    target = await resolveClickUp(cu, parsed);
  } catch (e) {
    throw new HttpError(e.status === 404 ? 404 : 400, e.message);
  }
  const id = `clickup-${target.folderId || target.listId}`;
  const existing = await ctx.kv.get(`project:${id}`, 'json');
  if (existing) throw new HttpError(409, `${existing.name} is already on Sprint Hub.`);
  const teamId = target.teamId || parsed.teamId || null;
  const doc = {
    id,
    source: 'clickup',
    name: String(ctx.data.name || '').trim() || target.name,
    site: 'app.clickup.com',
    teamId,
    folderId: target.folderId,
    listId: target.listId,
    spaceId: target.spaceId || null,
    projectKey: null,
    boardId: null,
    boardName: target.name,
    boardUrl: String(ctx.data.url).trim(),
    pointsField: null,
    addedBy: ctx.user.email,
    addedAt: new Date().toISOString(),
  };
  await ctx.kv.put(`project:${id}`, JSON.stringify(doc));
  return pub(doc);
}
