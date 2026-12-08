// Jira Kanban boards -> normalised items for lib/kanban.js.
const DAY = 864e5;
const toMs = (d) => (d ? Date.parse(String(d).replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) : NaN);

export async function gatherJiraKanban(jira, project, { now = new Date(), lookbackWeeks = 12 } = {}) {
  const nowMs = now.getTime();
  const pf = project.pointsField;
  const fields = ['summary', 'status', 'issuetype', 'assignee', 'parent', 'created', 'resolutiondate', 'timeoriginalestimate', 'timespent'];
  if (pf) fields.push(pf);
  const days = Math.max(14, Math.round(lookbackWeeks * 7));
  const [issues, statuses] = await Promise.all([
    jira.boardIssues(project.boardId, `statusCategory != Done OR resolved >= -${days}d`, fields, 'changelog'),
    jira.statuses().catch(() => []),
  ]);
  const catByName = {};
  for (const st of statuses || []) catByName[(st.name || '').toLowerCase()] = st.statusCategory?.key;

  const items = issues.map((i) => {
    const f = i.fields || {};
    const created = toMs(f.created) || nowMs;
    const transitions = (i.changelog?.histories || [])
      .flatMap((h) => (h.items || []).filter((x) => x.field === 'status').map((x) => ({ at: toMs(h.created), from: x.fromString, to: x.toString })))
      .filter((t) => isFinite(t.at))
      .sort((a, b) => a.at - b.at || (a.to === b.from ? -1 : b.to === a.from ? 1 : 0));
    const history = [{ status: transitions[0]?.from || f.status?.name || '', since: created }, ...transitions.map((t) => ({ status: t.to, since: t.at }))];
    const parent = f.parent;
    const parentIsEpic = parent?.fields?.issuetype?.hierarchyLevel === 1 || /epic/i.test(parent?.fields?.issuetype?.name || '');
    const cat = f.status?.statusCategory?.key || 'new';
    const resolved = toMs(f.resolutiondate);
    return {
      key: i.key,
      url: `https://${project.site}/browse/${i.key}`,
      summary: f.summary || '',
      type: f.issuetype?.name || 'Issue',
      status: f.status?.name || '',
      cat,
      assignee: f.assignee?.displayName || 'Unassigned',
      epic: parentIsEpic ? parent.fields.summary : '',
      parentKey: f.issuetype?.subtask ? parent?.key || '' : '',
      parentSummary: f.issuetype?.subtask ? parent?.fields?.summary || '' : '',
      points: pf && typeof f[pf] === 'number' ? f[pf] : null,
      estimateH: f.timeoriginalestimate ? f.timeoriginalestimate / 3600 : 0,
      spentH: f.timespent ? f.timespent / 3600 : 0,
      created,
      done: cat === 'done' ? (isFinite(resolved) ? resolved : transitions.filter((t) => catByName[(t.to || '').toLowerCase()] === 'done').at(-1)?.at || null) : null,
      history,
    };
  });
  const names = new Set(items.flatMap((i) => i.history.map((h) => h.status)).concat(items.map((i) => i.status)));
  return {
    source: 'jira',
    statuses: [...names].filter(Boolean).map((n) => ({ name: n, cat: catByName[n.toLowerCase()] || items.find((i) => i.status === n)?.cat || 'indeterminate' })),
    items,
  };
}
