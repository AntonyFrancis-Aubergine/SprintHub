// Turns raw Jira responses into one sprint-report object the web app renders.
// gatherRaw() talks to Jira; buildReport() is pure so it can be unit-tested.

const HISTORY = 10;
const DAY = 864e5;

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);
const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

export async function gatherRaw(jira, project, sprintId) {
  const { boardId, projectKey, pointsField } = project;
  const sprints = (await jira.sprints(boardId)).filter((s) => s.originBoardId === undefined || s.originBoardId === boardId);
  const started = sprints.filter((s) => s.state !== 'future' && s.startDate);
  started.sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
  if (!started.length) return { sprints, empty: true };

  const selected =
    (sprintId && started.find((s) => s.id === Number(sprintId))) ||
    started.find((s) => s.state === 'active') ||
    started[started.length - 1];
  const idx = started.findIndex((s) => s.id === selected.id);
  const window = started.slice(Math.max(0, idx - HISTORY + 1), idx + 1);

  const fields = ['summary', 'status', 'issuetype', 'assignee', 'parent', 'created', 'resolutiondate', 'priority', 'closedSprints', 'flagged'];
  if (pointsField) fields.push(pointsField);

  const safe = (p, fallback) => p.catch(() => fallback);
  const ids = window.map((s) => s.id).join(',');
  const nextSprint = sprints
    .filter((s) => s.state === 'future' || (s.startDate && new Date(s.startDate) > new Date(selected.startDate)))
    .sort((a, b) => (a.startDate ? Date.parse(a.startDate) : Infinity) - (b.startDate ? Date.parse(b.startDate) : Infinity) || a.id - b.id)[0] || null;

  const [velocity, reports, issues, bugs, windowIssues, versions, flowIssues, statuses] = await Promise.all([
    safe(jira.velocity(boardId), null),
    Promise.all(window.map((s) => safe(jira.sprintReport(boardId, s.id), null))),
    jira.sprintIssues(selected.id, fields),
    projectKey
      ? safe(jira.searchJql(`project = "${projectKey}" AND issuetype = Bug AND (created >= -180d OR resolved >= -180d)`, ['created', 'resolutiondate']), [])
      : [],
    safe(jira.searchJql(`sprint in (${ids}) AND issuetype not in subtaskIssueTypes()`, ['parent', 'status', 'timeoriginalestimate', 'timespent', ...(pointsField ? [pointsField] : [])], 1500), []),
    projectKey ? safe(jira.versions(projectKey), []) : [],
    safe(jira.searchJql(`sprint = ${selected.id}`, ['status', 'created', 'resolutiondate'], 200, 'changelog'), []),
    safe(jira.statuses(), []),
  ]);
  return { sprints: started, selected, nextSprint, window, velocity, reports, issues, bugs, windowIssues, versions, flowIssues, statuses };
}

function historyRow(sprint, report, velocity) {
  const v = velocity?.velocityStatEntries?.[sprint.id];
  const c = report?.contents || {};
  const added = new Set(Object.keys(c.issueKeysAddedDuringSprint || {}));
  const est = (i) => num(i.estimateStatistic?.statFieldValue?.value);
  const all = [...(c.completedIssues || []), ...(c.issuesNotCompletedInCurrentSprint || []), ...(c.puntedIssues || [])];
  const committedFallback = all.filter((i) => !added.has(i.key)).reduce((s, i) => s + est(i), 0);
  return {
    id: sprint.id,
    name: sprint.name,
    state: sprint.state,
    start: iso(sprint.startDate),
    end: iso(sprint.endDate),
    goal: sprint.goal || '',
    committed: v ? num(v.estimated?.value) : committedFallback,
    completed: v ? num(v.completed?.value) : num(c.completedIssuesEstimateSum?.value),
    issuesDone: (c.completedIssues || []).length,
    notDone: (c.issuesNotCompletedInCurrentSprint || []).length,
    added: added.size,
    removed: (c.puntedIssues || []).length,
    hasReport: !!report,
    sayDo: (v ? num(v.estimated?.value) : committedFallback) > 0 ? Math.round(((v ? num(v.completed?.value) : num(c.completedIssuesEstimateSum?.value)) / (v ? num(v.estimated?.value) : committedFallback)) * 100) : null,
  };
}

function weekdays(start, end) {
  const out = [];
  for (let t = Date.parse(start + 'T00:00:00Z'); t <= Date.parse(end + 'T00:00:00Z'); t += DAY) {
    const d = new Date(t);
    if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

function monthBuckets(endIso, n) {
  const end = new Date(endIso + 'T00:00:00Z');
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - i, 1));
    out.push({ key: d.toISOString().slice(0, 7), label: d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }) });
  }
  return out;
}

export function buildReport(project, raw, now = new Date()) {
  if (raw.empty) return { project: publicProject(project), empty: true, sprints: [] };
  const { selected, window, velocity, reports, issues, bugs, windowIssues = [], versions, sprints, nextSprint = null, flowIssues = [], statuses: jiraStatuses = [] } = raw;
  const pf = project.pointsField;
  const today = iso(now);

  const history = window.map((s, i) => historyRow(s, reports[i], velocity));
  const cur = history[history.length - 1];
  const prev = history.length > 1 ? history[history.length - 2] : null;

  const list = issues.map((i) => {
    const f = i.fields || {};
    const pts = pf ? f[pf] : null;
    return {
      key: i.key,
      url: i.url || `https://${project.site}/browse/${i.key}`,
      summary: f.summary || '',
      type: f.issuetype?.name || 'Issue',
      status: f.status?.name || '',
      cat: f.status?.statusCategory?.key || 'new',
      epic: f.parent?.fields?.issuetype?.hierarchyLevel === 1 || !f.parent?.fields?.issuetype ? f.parent?.fields?.summary || '' : '',
      points: typeof pts === 'number' ? pts : null,
      assignee: f.assignee?.displayName || 'Unassigned',
      created: iso(f.created),
      resolved: iso(f.resolutiondate),
      sprintsCount: (Array.isArray(f.closedSprints) ? f.closedSprints.length : 0) + 1,
      parentKey: f.parentRef?.key || (f.issuetype?.subtask ? f.parent?.key || '' : ''),
      parentSummary: f.parentRef?.summary || (f.issuetype?.subtask ? f.parent?.fields?.summary || '' : ''),
      flagged: !!f.flagged,
    };
  });
  const order = { indeterminate: 0, new: 1, done: 2 };
  list.sort((a, b) => order[a.cat] - order[b.cat] || a.key.localeCompare(b.key, undefined, { numeric: true }));

  const done = list.filter((i) => i.cat === 'done');
  const open = list.filter((i) => i.cat !== 'done');
  const estimated = list.filter((i) => i.points !== null);
  const pointsTotal = estimated.reduce((s, i) => s + i.points, 0);
  const pointsDone = done.reduce((s, i) => s + (i.points || 0), 0);
  const isBug = (i) => /bug|defect/i.test(i.type);
  const openBugs = open.filter(isBug).length;
  const bugsClosed = done.filter(isBug).length;
  const inReview = open.filter((i) => /review|qa|test/i.test(i.status)).length;
  const closedHist = history.filter((h) => h.state === 'closed');
  const last3 = closedHist.slice(-3);
  const avg3 = last3.length ? Math.round(last3.reduce((s, h) => s + h.completed, 0) / last3.length) : 0;
  const avgAll = closedHist.length ? Math.round(closedHist.reduce((s, h) => s + h.completed, 0) / closedHist.length) : 0;

  const statusCount = {};
  for (const i of list) {
    statusCount[i.status] = statusCount[i.status] || { name: i.status, cat: i.cat, count: 0 };
    statusCount[i.status].count++;
  }
  const statuses = Object.values(statusCount).sort((a, b) => order[a.cat] - order[b.cat] || b.count - a.count);
  const typeCount = {};
  for (const i of list) typeCount[i.type] = (typeCount[i.type] || 0) + 1;
  const types = Object.entries(typeCount).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);

  const months = monthBuckets(cur.end || today, 5);
  const bugsByMonth = months.map((m) => ({
    label: m.label,
    created: bugs.filter((b) => (b.fields?.created || '').slice(0, 7) === m.key).length,
    resolved: bugs.filter((b) => (b.fields?.resolutiondate || '').slice(0, 7) === m.key).length,
  }));
  const bugTotals = {
    created: bugsByMonth.reduce((s, m) => s + m.created, 0),
    resolved: bugsByMonth.reduce((s, m) => s + m.resolved, 0),
  };

  // Feature-wise estimated vs actual, grouped by epic, across the sprint window.
  // Uses Jira time tracking (hours) when the team logs time in Jira, otherwise story points.
  const useHours = windowIssues.some((i) => num(i.fields?.timespent) > 0);
  const fmap = {};
  for (const i of windowIssues) {
    const f = i.fields || {};
    const p = f.parent?.fields;
    const name = p && (p.issuetype?.hierarchyLevel === 1 || !p.issuetype) ? p.summary : 'No epic';
    const g = (fmap[name] = fmap[name] || { name, estimated: 0, actual: 0, issues: 0, done: 0, unestimated: 0 });
    const isDone = f.status?.statusCategory?.key === 'done';
    g.issues++;
    if (isDone) g.done++;
    if (useHours) {
      g.estimated += num(f.timeoriginalestimate) / 3600;
      g.actual += num(f.timespent) / 3600;
      if (!num(f.timeoriginalestimate)) g.unestimated++;
    } else {
      const pts = pf ? f[pf] : null;
      if (typeof pts === 'number') {
        g.estimated += pts;
        if (isDone) g.actual += pts;
      } else g.unestimated++;
    }
  }
  let features = Object.values(fmap).map((g) => ({ ...g, estimated: Math.round(g.estimated * 10) / 10, actual: Math.round(g.actual * 10) / 10 }));
  features.sort((a, b) => (a.name === 'No epic') - (b.name === 'No epic') || b.estimated - a.estimated || b.issues - a.issues);
  features = features.slice(0, 8);
  const featureMode = useHours ? 'hours' : pf ? 'points' : 'issues';
  if (featureMode === 'issues') features = features.map((g) => ({ ...g, estimated: g.issues, actual: g.done }));

  const since = window[0]?.startDate ? iso(window[0].startDate) : '';
  const releases = (versions || [])
    .filter((v) => !v.archived && ((v.released && v.releaseDate && v.releaseDate >= since) || (!v.released && v.name !== 'Not for Release')))
    .map((v) => ({ name: v.name, date: v.releaseDate || '', released: !!v.released }))
    .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  const shipped = releases.filter((r) => r.released && r.date);
  const gaps = shipped.slice(1).map((r, i) => (Date.parse(r.date) - Date.parse(shipped[i].date)) / DAY).sort((a, b) => a - b);
  const medianCadence = gaps.length ? (gaps.length % 2 ? gaps[(gaps.length - 1) / 2] : (gaps[gaps.length / 2 - 1] + gaps[gaps.length / 2]) / 2) : null;

  // Carry-over aging: open issues that have already been through earlier sprints.
  const carryAging = open
    .filter((i) => i.sprintsCount >= 2)
    .sort((a, b) => b.sprintsCount - a.sprintsCount || a.key.localeCompare(b.key, undefined, { numeric: true }))
    .map((i) => ({ key: i.key, url: i.url, summary: i.summary, status: i.status, cat: i.cat, sprints: i.sprintsCount, points: i.points, type: i.type }));

  const flow = buildFlow(flowIssues, jiraStatuses, list, now);
  const urlOf = Object.fromEntries(list.map((i) => [i.key, i.url]));
  flow.oldestOpen = flow.oldestOpen.map((o) => ({ ...o, url: urlOf[o.key] || `https://${project.site}/browse/${o.key}` }));
  const sayDoVals = history.filter((h) => h.state === 'closed' && h.sayDo !== null).map((h) => h.sayDo);
  const sayDoAvg = sayDoVals.length ? Math.round(sayDoVals.reduce((a, b) => a + b, 0) / sayDoVals.length) : null;

  const kpis = {
    pointsDone, pointsTotal, issuesDone: done.length, issuesTotal: list.length,
    carryOver: open.length, inReview, avg3, avgAll, openBugs, bugsClosed,
    unestimated: list.length - estimated.length,
    unestimatedPct: list.length ? Math.round(((list.length - estimated.length) / list.length) * 100) : 0,
  };

  return {
    project: publicProject(project),
    source: raw.source || 'jira',
    generatedAt: now.toISOString(),
    sprint: { id: selected.id, name: selected.name, state: selected.state, start: cur.start, end: cur.end, goal: selected.goal || '' },
    sprints: sprints.slice().reverse().map((s) => ({ id: s.id, name: s.name, state: s.state, start: iso(s.startDate), end: iso(s.endDate) })),
    kpis, prev, history, statuses, types, issues: list, bugsByMonth, bugTotals,
    features, featureMode, featureIssueTotal: windowIssues.length, releases, medianCadence,
    carryAging, flow, sayDoAvg,
    nextSprint: nextSprint ? { id: nextSprint.id, name: nextSprint.name, goal: nextSprint.goal || '', state: nextSprint.state } : null,
    email: summaryEmail({ selected, cur, nextSprint, list, done, open, kpis, releases, pf }),
    headline: headline(selected, kpis),
    lede: lede(kpis, cur, pf, raw),
    fixes: fixes(kpis, history, selected, pf),
  };
}

function publicProject(p) {
  return { id: p.id, name: p.name, source: p.source || 'jira', site: p.site, projectKey: p.projectKey, boardId: p.boardId, boardName: p.boardName, boardUrl: p.boardUrl };
}

function headline(s, k) {
  const verb = s.state === 'active' ? 'is at' : 'closed with';
  if (k.pointsTotal > 0) {
    return `${s.name} ${verb} ${k.pointsDone} of ${k.pointsTotal} estimated points and ${k.issuesDone} of ${k.issuesTotal} issues done`;
  }
  return `${s.name} ${verb} ${k.issuesDone} of ${k.issuesTotal} issues done`;
}

function lede(k, cur, pf, raw = {}) {
  const parts = [];
  if (k.carryOver) parts.push(`${k.carryOver} issue${k.carryOver === 1 ? '' : 's'} ${cur.state === 'active' ? 'still open' : 'carried over'}${k.inReview ? `, ${k.inReview} of them in review or testing` : ''}.`);
  else parts.push('Every issue in the sprint is done.');
  if (k.openBugs) parts.push(`${k.openBugs} open bug${k.openBugs === 1 ? '' : 's'} in the sprint, ${k.bugsClosed} closed.`);
  if (pf && k.unestimated) parts.push(`${k.unestimated} of ${k.issuesTotal} issues have no story points, so point-based figures understate the work.`);
  if (!pf) parts.push(raw.source === 'clickup' ? 'Sprint points are not used on these lists, so figures are task counts.' : 'This board has no story point field set, so figures are issue counts.');
  return parts.join(' ');
}

function fixes(k, history, s, pf) {
  const out = [];
  if (pf && k.unestimatedPct >= 20) out.push({ title: 'Estimate everything at planning', body: `${k.unestimated} of ${k.issuesTotal} issues (${k.unestimatedPct}%) have no story points. Velocity and estimate-vs-actual figures understate the real load.` });
  const zero = history.filter((h) => h.committed === 0 && h.hasReport).map((h) => h.name);
  if (pf && zero.length) out.push({ title: 'Start sprints with committed scope', body: `${zero.join(', ')} started with 0 committed points. Add issues before starting the sprint so committed vs completed means something.` });
  if (k.inReview >= 3) out.push({ title: 'Clear the review queue', body: `${k.inReview} issues are waiting in review or testing. Finish them before pulling in new work.` });
  if (!s.goal) out.push({ title: 'Set a sprint goal', body: `${s.name} has no goal set. A one-line goal makes the sprint summary easier to judge.` });
  if (k.issuesTotal && k.carryOver / k.issuesTotal > 0.4) out.push({ title: 'Plan to capacity', body: `${Math.round((k.carryOver / k.issuesTotal) * 100)}% of the sprint is not done. Bring fewer issues in, or split large ones.` });
  if (k.openBugs >= 5) out.push({ title: 'Schedule bug fixing', body: `${k.openBugs} bugs are open in this sprint. Reserve capacity for them in the next one.` });
  return out.slice(0, 4);
}

const toMs = (d) => (d ? Date.parse(String(d).replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) : NaN);
const days = (ms) => Math.round((ms / DAY) * 10) / 10;

// Time in status and cycle time from issue changelogs.
export function buildFlow(flowIssues, statuses, list, now = new Date()) {
  const catByName = {};
  const display = {};
  for (const st of statuses || []) catByName[(st.name || '').toLowerCase()] = st.statusCategory?.key;
  for (const i of list) display[i.status.toLowerCase()] = i.status;
  for (const i of list) catByName[i.status.toLowerCase()] = catByName[i.status.toLowerCase()] || i.cat;
  const catOf = (name) => catByName[(name || '').toLowerCase()] || 'indeterminate';
  const nowMs = now.getTime();

  const totals = {}; // status -> { ms, issues }
  const cycles = [];
  const ages = [];
  for (const it of flowIssues || []) {
    const f = it.fields || {};
    const histories = (it.changelog?.histories || [])
      .flatMap((h) => (h.items || []).filter((x) => x.field === 'status').map((x) => ({ at: toMs(h.created), from: x.fromString, to: x.toString })))
      .filter((t) => isFinite(t.at))
      // Same-timestamp transitions: put the one that leads into the other first.
      .sort((a, b) => a.at - b.at || (a.to === b.from ? -1 : b.to === a.from ? 1 : 0));
    const createdMs = toMs(f.created);
    if (!isFinite(createdMs)) continue;
    const resolvedMs = toMs(f.resolutiondate);
    const isDone = f.status?.statusCategory?.key === 'done';
    const endMs = isDone && isFinite(resolvedMs) ? resolvedMs : nowMs;

    let status = histories[0]?.from || f.status?.name || '';
    let since = createdMs;
    const seen = new Set();
    const add = (raw, ms) => {
      if (!raw || ms <= 0 || catOf(raw) === 'done') return;
      const k = raw.toLowerCase();
      display[k] = display[k] || raw;
      totals[k] = totals[k] || { ms: 0, issues: 0, cat: catOf(raw) };
      totals[k].ms += ms;
      if (!seen.has(k)) { totals[k].issues++; seen.add(k); }
    };
    let started = null;
    for (const t of histories) {
      add(status, Math.min(t.at, endMs) - since);
      if (started === null && catOf(t.to) === 'indeterminate') started = t.at;
      status = t.to;
      since = t.at;
    }
    if (!isDone) {
      add(status, nowMs - since);
      ages.push({ key: it.key, status: f.status?.name || status, days: days(nowMs - since) });
    } else if (started !== null && isFinite(resolvedMs) && resolvedMs >= started) {
      cycles.push({ key: it.key, days: days(resolvedMs - started) });
    }
  }
  const order = { new: 0, indeterminate: 1, done: 2 };
  const timeInStatus = Object.entries(totals)
    .map(([k, t]) => ({ name: display[k] || k, cat: t.cat, avgDays: days(t.ms / t.issues), issues: t.issues }))
    .sort((a, b) => order[a.cat] - order[b.cat] || b.avgDays - a.avgDays);
  const sorted = cycles.map((c) => c.days).sort((a, b) => a - b);
  const pct = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] : null);
  return {
    timeInStatus,
    cycle: { count: sorted.length, median: pct(50), p85: pct(85), items: cycles.sort((a, b) => b.days - a.days).slice(0, 10) },
    oldestOpen: ages.sort((a, b) => b.days - a.days).slice(0, 8),
    covered: (flowIssues || []).length,
  };
}

function summaryEmail({ selected, cur, nextSprint, list, done, open, kpis, releases, pf }) {
  const n = (selected.name.match(/sprint\s*#?\s*(\d+)/i) || selected.name.match(/(\d+)\s*$/) || [])[1] || selected.name;
  const d = (x) => (x ? new Date(x + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');
  const subject = `Sprint ${n} Summary - ${d(cur.start)} to ${d(cur.end)}`;
  const inSprint = releases.filter((r) => r.released && r.date && r.date >= cur.start && r.date <= addDays(cur.end, 3));
  const byEpic = {};
  for (const i of done) (byEpic[i.epic || 'Other improvements'] = byEpic[i.epic || 'Other improvements'] || []).push(i);
  const carriedPts = open.reduce((s, i) => s + (i.points || 0), 0);
  const nextName = nextSprint?.name || 'the next sprint';
  const lines = [];
  lines.push('Hi all,', '');
  lines.push(`${selected.name} (${d(cur.start)} – ${d(cur.end)}) ${selected.state === 'active' ? 'is wrapping up' : 'has been completed'}${nextSprint ? ` and ${nextSprint.name} ${nextSprint.state === 'active' ? 'has started' : 'is next'}` : ''}. Here is the summary.`, '');
  lines.push('Key Releases');
  if (inSprint.length) inSprint.forEach((r) => lines.push(`- ${r.name}: released to production on ${d(r.date)}`));
  else lines.push('- No production release this sprint.');
  lines.push('', 'Key Features Delivered');
  if (!done.length) lines.push('- No issues completed.');
  for (const [epic, items] of Object.entries(byEpic)) {
    lines.push(epic);
    items.forEach((i) => lines.push(`- ${i.key}: ${i.summary}`));
  }
  lines.push('', 'Sprint Metrics');
  if (pf) {
    lines.push(`- Story Points Released: ${kpis.pointsDone}`);
    lines.push(`- Carried Over Story Points: ${carriedPts}${kpis.unestimated ? ` (${open.filter((i) => i.points === null).length} carried issues are unestimated)` : ''}`);
  }
  lines.push(`- Issues completed: ${kpis.issuesDone} of ${kpis.issuesTotal}`);
  lines.push('', `Features Moved to ${nextName}`);
  if (!open.length) lines.push('- None. Everything in the sprint was completed.');
  open.forEach((i) => lines.push(`- ${i.key}: ${i.summary} (${i.status})`));
  lines.push('', `${nextName} Focus`);
  lines.push(nextSprint?.goal ? `- ${nextSprint.goal}` : '- [Add the focus for the next sprint]');
  lines.push('', 'Resource / Capacity Changes', '- None', '', 'Thanks,');
  return { subject, body: lines.join('\n') };
}

function addDays(isoDate, n) {
  return new Date(Date.parse(isoDate + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
}
