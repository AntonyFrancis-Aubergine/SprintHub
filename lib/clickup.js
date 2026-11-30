// ClickUp support: link parsing, a small API v2 client, and an adapter that turns a ClickUp
// sprint folder into the same "raw" shape lib/report.js builds Jira reports from.
// Sprints = the Lists inside a Sprint Folder (Sprints ClickApp) or any Folder whose Lists have dates.

const API = 'https://api.clickup.com/api/v2';
const DAY = 864e5;
const HISTORY = 10;

export class ClickUpError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// https://app.clickup.com/9012345/v/f/9011111/9010000         folder
// https://app.clickup.com/9012345/v/l/li/901234567            list
// https://app.clickup.com/9012345/v/b/6-901234567-2           view (6 = list, 5 = folder, 4 = space)
// https://app.clickup.com/9012345/v/s/9010000                 space
// https://app.clickup.com/t/86abc123                          task
export function parseClickUpUrl(input) {
  let u;
  try {
    u = new URL(String(input || '').trim());
  } catch {
    return null;
  }
  if (!/(^|\.)clickup\.com$/i.test(u.hostname)) return null;
  const p = u.pathname;
  const out = { source: 'clickup', teamId: (p.match(/^\/(\d+)\//) || [])[1] || null, folderId: null, listId: null, spaceId: null, taskId: null };
  const view = p.match(/\/v\/[a-z]+\/(\d+)-(\d+)-\d+/i);
  if (view) {
    const [, type, id] = view;
    if (type === '6') out.listId = id;
    else if (type === '5') out.folderId = id;
    else if (type === '4') out.spaceId = id;
  }
  out.listId = out.listId || (p.match(/\/li\/(\d+)/) || [])[1] || null;
  out.folderId = out.folderId || (p.match(/\/v\/(?:[a-z]+\/)?f\/(\d+)/i) || [])[1] || null;
  out.spaceId = out.spaceId || (p.match(/\/v\/s\/(\d+)/i) || [])[1] || null;
  out.taskId = (p.match(/\/t\/(?:\d+\/)?([a-z0-9-]+)/i) || [])[1] || null;
  if (!out.folderId && !out.listId && !out.spaceId && !out.taskId) {
    throw new Error('Could not find a Folder, List or Space in that ClickUp link. Open the sprint folder in ClickUp and copy its URL.');
  }
  return out;
}

export function clickupClient({ token, fetchImpl = (...a) => fetch(...a) }) {
  async function get(path, params) {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    const res = await fetchImpl(API + path + qs, { headers: { Authorization: token, Accept: 'application/json' } });
    if (!res.ok) {
      let detail = '';
      try { const b = await res.json(); detail = b.err || b.ECODE || ''; } catch { /* not JSON */ }
      if (res.status === 401) throw new ClickUpError('ClickUp rejected the API token. Check it in Settings.', 401);
      if (res.status === 404) throw new ClickUpError(`Not found in ClickUp${detail ? ': ' + detail : ''}`, 404);
      if (res.status === 429) throw new ClickUpError('ClickUp rate limit reached. Try again in a minute.', 429);
      throw new ClickUpError(`ClickUp ${res.status} on ${path}${detail ? ': ' + detail : ''}`, res.status);
    }
    return res.json();
  }
  async function listTasks(listId, extra = {}) {
    const out = [];
    for (let page = 0; page < 20; page++) {
      const r = await get(`/list/${listId}/task`, { include_closed: 'true', subtasks: 'true', include_timl: 'true', ...extra, page: String(page) });
      out.push(...(r.tasks || []));
      if (r.last_page !== false || !(r.tasks || []).length) break;
    }
    return out;
  }
  return {
    user: () => get('/user'),
    teams: () => get('/team'),
    list: (id) => get(`/list/${id}`),
    folder: (id) => get(`/folder/${id}`),
    folderLists: (id, archived) => get(`/folder/${id}/list`, { archived: archived ? 'true' : 'false' }),
    spaceFolders: (id) => get(`/space/${id}/folder`, { archived: 'false' }),
    task: (id) => get(`/task/${id}`),
    customItems: (teamId) => get(`/team/${teamId}/custom_item`),
    timeInStatus: (ids) => get(`/task/bulk_time_in_status/task_ids?${ids.map((i) => 'task_ids=' + encodeURIComponent(i)).join('&')}`),
    listTasks,
  };
}

// Work out which Folder (or single List) a pasted link points at.
export async function resolveClickUp(cu, parsed) {
  let { folderId, listId, spaceId, teamId } = parsed;
  if (parsed.taskId && !folderId && !listId) {
    const t = await cu.task(parsed.taskId);
    listId = t.list?.id;
    folderId = t.folder?.hidden ? null : t.folder?.id;
    teamId = teamId || t.team_id;
  }
  if (spaceId && !folderId && !listId) {
    const { folders = [] } = await cu.spaceFolders(spaceId);
    const sprintFolder = folders.find((f) => /sprint/i.test(f.name)) || folders.find((f) => (f.lists || []).some((l) => l.start_date));
    if (!sprintFolder) throw new ClickUpError('No sprint folder found in that Space. Paste the link of the folder that holds your sprints.', 404);
    folderId = sprintFolder.id;
  }
  if (listId && !folderId) {
    const l = await cu.list(listId);
    if (l.folder && !l.folder.hidden) folderId = l.folder.id;
    spaceId = spaceId || l.space?.id;
  }
  if (folderId) {
    const f = await cu.folder(folderId);
    return { teamId, folderId, listId: null, spaceId: f.space?.id || spaceId, name: f.name, kind: 'folder' };
  }
  const l = await cu.list(listId);
  return { teamId, folderId: null, listId, spaceId: l.space?.id || spaceId, name: l.name, kind: 'list' };
}

const msIso = (ms) => (ms ? new Date(Number(ms)).toISOString() : null);
const catOf = (type) => (type === 'closed' || type === 'done' ? 'done' : type === 'open' ? 'new' : 'indeterminate');

function epicOf(task, byId) {
  const cf = (task.custom_fields || []).find((f) => /epic|feature|module/i.test(f.name) && f.value !== undefined && f.value !== null && f.value !== '');
  if (cf) {
    const opts = cf.type_config?.options || [];
    if (cf.type === 'drop_down') {
      const o = opts.find((x) => x.orderindex === cf.value || x.id === cf.value);
      if (o) return o.name || o.label;
    } else if (cf.type === 'labels' && Array.isArray(cf.value)) {
      const names = cf.value.map((v) => opts.find((o) => o.id === v)).filter(Boolean).map((o) => o.label || o.name);
      if (names.length) return names[0];
    } else if (typeof cf.value === 'string') return cf.value;
  }
  // Subtasks inherit their parent's epic/feature; top-level tasks with no field have none.
  if (task.parent && byId[task.parent]) return epicOf(byId[task.parent], byId) || byId[task.parent].name;
  return '';
}

function typeOf(task, customItems) {
  const named = customItems[task.custom_item_id];
  if (named) return named;
  if ((task.tags || []).some((t) => /bug|defect/i.test(t.name))) return 'Bug';
  return 'Task';
}

// Convert ClickUp data into the raw object buildReport() expects (Jira-shaped).
export async function gatherClickUp(cu, project, sprintId, now = new Date()) {
  let lists;
  if (project.folderId) {
    const [a, b] = await Promise.all([cu.folderLists(project.folderId, false), cu.folderLists(project.folderId, true).catch(() => ({ lists: [] }))]);
    const seen = new Set();
    lists = [...(a.lists || []), ...(b.lists || [])].filter((l) => !seen.has(l.id) && seen.add(l.id));
  } else {
    lists = [await cu.list(project.listId)];
  }
  const nowMs = now.getTime();
  // No dated lists = not using sprints: the API layer switches to the Kanban report.
  if (!lists.some((l) => Number(l.start_date))) return { kanban: true };
  const sprintsAll = lists
    .map((l) => {
      const start = Number(l.start_date) || null;
      const due = Number(l.due_date) || null;
      const s = start || (lists.length === 1 ? nowMs - 13 * DAY : null);
      const e = due || (s ? s + 13 * DAY : null);
      return { id: l.id, name: l.name, startMs: s, endMs: e, goal: l.content || '' };
    })
    .filter((s) => s.startMs)
    .sort((a, b) => a.startMs - b.startMs)
    .map((s) => ({ ...s, state: s.startMs > nowMs ? 'future' : s.endMs < nowMs ? 'closed' : 'active', startDate: msIso(s.startMs), endDate: msIso(s.endMs) }));
  const started = sprintsAll.filter((s) => s.state !== 'future');
  if (!started.length) return { empty: true, sprints: [] };

  const selected = (sprintId && started.find((s) => String(s.id) === String(sprintId))) || started.find((s) => s.state === 'active') || started[started.length - 1];
  const idx = started.findIndex((s) => s.id === selected.id);
  const window = started.slice(Math.max(0, idx - HISTORY + 1), idx + 1);
  const nextSprint = sprintsAll.find((s) => s.startMs > selected.startMs && s.id !== selected.id) || null;

  const [taskLists, items] = await Promise.all([
    Promise.all(window.map((s) => cu.listTasks(s.id))),
    project.teamId ? cu.customItems(project.teamId).catch(() => ({ custom_items: [] })) : { custom_items: [] },
  ]);
  const customItems = Object.fromEntries((items.custom_items || []).map((c) => [c.id, c.name]));
  const byId = {};
  const sprintCount = {};
  taskLists.forEach((ts) => ts.forEach((t) => { byId[t.id] = t; sprintCount[t.id] = (sprintCount[t.id] || 0) + 1; }));
  const usesPoints = Object.values(byId).some((t) => typeof t.points === 'number');
  const pointsField = usesPoints ? 'points' : null;

  const toIssue = (t) => {
    const epic = epicOf(t, byId);
    const fields = {
      summary: t.name,
      status: { name: t.status?.status || '', statusCategory: { key: catOf(t.status?.type) } },
      issuetype: { name: typeOf(t, customItems) },
      assignee: t.assignees?.[0] ? { displayName: t.assignees[0].username || t.assignees[0].email } : null,
      parent: epic ? { fields: { summary: epic, issuetype: { hierarchyLevel: 1 } } } : undefined,
      created: msIso(t.date_created),
      resolutiondate: msIso(t.date_done || t.date_closed),
      closedSprints: Array(Math.max(0, (sprintCount[t.id] || 1) - 1)).fill({}),
      timeoriginalestimate: t.time_estimate ? Math.round(t.time_estimate / 1000) : null,
      timespent: t.time_spent ? Math.round(t.time_spent / 1000) : null,
    };
    if (pointsField) fields.points = typeof t.points === 'number' ? t.points : null;
    const parent = t.parent ? byId[t.parent] : null;
    if (t.parent) fields.parentRef = { key: parent ? parent.custom_id || parent.id : t.parent, summary: parent?.name || '' };
    return { key: t.custom_id || t.id, url: t.url || `https://app.clickup.com/t/${t.id}`, fields };
  };

  const est = (t) => ({ key: t.custom_id || t.id, estimateStatistic: { statFieldValue: { value: typeof t.points === 'number' ? t.points : 0 } } });
  const reports = window.map((s, i) => {
    const ts = taskLists[i];
    const done = ts.filter((t) => catOf(t.status?.type) === 'done');
    const notDone = ts.filter((t) => catOf(t.status?.type) !== 'done');
    const added = ts.filter((t) => Number(t.date_created) > s.startMs);
    return {
      contents: {
        completedIssues: done.map(est),
        issuesNotCompletedInCurrentSprint: notDone.map(est),
        puntedIssues: [],
        issueKeysAddedDuringSprint: Object.fromEntries(added.map((t) => [t.custom_id || t.id, true])),
        completedIssuesEstimateSum: { value: done.reduce((a, t) => a + (typeof t.points === 'number' ? t.points : 0), 0) },
      },
    };
  });

  const selTasks = taskLists[taskLists.length - 1];
  const all = Object.values(byId);
  const bugs = all.filter((t) => /bug|defect/i.test(typeOf(t, customItems))).map((t) => ({ fields: { created: msIso(t.date_created), resolutiondate: msIso(t.date_done || t.date_closed) } }));

  // Time in status -> synthetic status changelog, so lib/report.js computes flow the same way.
  let flowIssues = [];
  const statusTypes = {};
  for (const t of all) if (t.status?.status) statusTypes[t.status.status.toLowerCase()] = { name: t.status.status, type: t.status.type };
  try {
    const ids = selTasks.map((t) => t.id).slice(0, 100);
    const tis = ids.length ? await cu.timeInStatus(ids) : {};
    flowIssues = selTasks.filter((t) => tis[t.id]).map((t) => {
      const h = (tis[t.id].status_history || [])
        .map((x) => ({ status: x.status, since: Number(x.total_time?.since) || null, type: x.type }))
        .filter((x) => x.since)
        .sort((a, b) => a.since - b.since);
      h.forEach((x) => { if (x.type) statusTypes[x.status.toLowerCase()] = { name: x.status, type: x.type }; });
      const histories = h.slice(1).map((x, i) => ({ created: msIso(x.since), items: [{ field: 'status', fromString: h[i].status, toString: x.status }] }));
      return {
        key: t.custom_id || t.id,
        fields: { created: msIso(h[0]?.since || t.date_created), resolutiondate: msIso(t.date_done || t.date_closed), status: { name: t.status?.status, statusCategory: { key: catOf(t.status?.type) } } },
        changelog: { histories },
      };
    });
  } catch { /* Time in Status ClickApp off or plan without it: flow section stays empty */ }
  const statuses = Object.values(statusTypes).map((s) => ({ name: s.name, statusCategory: { key: catOf(s.type) } }));

  return {
    source: 'clickup',
    pointsField,
    sprints: started,
    selected,
    nextSprint,
    window,
    velocity: null,
    reports,
    issues: selTasks.map(toIssue),
    bugs,
    windowIssues: all.map(toIssue),
    versions: [],
    flowIssues,
    statuses,
  };
}

// Kanban: every task in the folder/list that is open, or was updated in the last `lookbackWeeks`.
export async function gatherClickUpKanban(cu, project, { now = new Date(), lookbackWeeks = 12 } = {}) {
  const nowMs = now.getTime();
  let lists;
  if (project.folderId) {
    const r = await cu.folderLists(project.folderId, false);
    lists = r.lists || [];
  } else lists = [{ id: project.listId }];
  const since = String(nowMs - lookbackWeeks * 7 * DAY);
  const details = await Promise.all(lists.map((l) => cu.list(l.id).catch(() => null)));
  const statusTypes = {};
  for (const d of details) for (const st of d?.statuses || []) statusTypes[st.status.toLowerCase()] = { name: st.status, type: st.type };

  const [openSets, recentSets, items] = await Promise.all([
    Promise.all(lists.map((l) => cu.listTasks(l.id, { include_closed: 'false' }))),
    Promise.all(lists.map((l) => cu.listTasks(l.id, { date_updated_gt: since }))),
    project.teamId ? cu.customItems(project.teamId).catch(() => ({ custom_items: [] })) : { custom_items: [] },
  ]);
  const customItems = Object.fromEntries((items.custom_items || []).map((c) => [c.id, c.name]));
  const byId = {};
  [...openSets.flat(), ...recentSets.flat()].forEach((t) => { byId[t.id] = t; });
  for (const t of Object.values(byId)) if (t.status?.status) statusTypes[t.status.status.toLowerCase()] = statusTypes[t.status.status.toLowerCase()] || { name: t.status.status, type: t.status.type };
  const all = Object.values(byId).filter((t) => catOf(t.status?.type) !== 'done' || Number(t.date_done || t.date_closed) >= Number(since));

  // Status history from Time in Status (100 ids per call, max 300 tasks to stay fast).
  const history = {};
  const ids = all.map((t) => t.id).slice(0, 300);
  for (let k = 0; k < ids.length; k += 100) {
    try {
      const tis = await cu.timeInStatus(ids.slice(k, k + 100));
      for (const [id, v] of Object.entries(tis || {})) {
        history[id] = (v.status_history || [])
          .map((x) => ({ status: x.status, since: Number(x.total_time?.since) || 0 }))
          .filter((x) => x.since)
          .sort((a, b) => a.since - b.since);
      }
    } catch { break; /* Time in Status not available: cycle time falls back to created -> done */ }
  }

  return {
    source: 'clickup',
    statuses: Object.values(statusTypes).map((s) => ({ name: s.name, cat: catOf(s.type) })),
    items: all.map((t) => {
      const parent = t.parent ? byId[t.parent] : null;
      return {
        key: t.custom_id || t.id,
        url: t.url || `https://app.clickup.com/t/${t.id}`,
        summary: t.name,
        type: typeOf(t, customItems),
        status: t.status?.status || '',
        cat: catOf(t.status?.type),
        assignee: t.assignees?.[0]?.username || t.assignees?.[0]?.email || 'Unassigned',
        epic: epicOf(t, byId),
        parentKey: t.parent ? (parent ? parent.custom_id || parent.id : t.parent) : '',
        parentSummary: parent?.name || '',
        points: typeof t.points === 'number' ? t.points : null,
        estimateH: t.time_estimate ? t.time_estimate / 36e5 : 0,
        spentH: t.time_spent ? t.time_spent / 36e5 : 0,
        created: Number(t.date_created) || nowMs,
        done: Number(t.date_done || t.date_closed) || null,
        history: history[t.id] || [],
      };
    }),
  };
}
