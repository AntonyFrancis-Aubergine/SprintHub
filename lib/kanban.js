// Kanban (flow) report: for boards without sprints. Pure function over normalised items so any
// source (ClickUp now, Jira kanban later) can feed it.
//
// item: { key, url, summary, type, status, cat ('new'|'indeterminate'|'done'), assignee, epic,
//         parentKey, parentSummary, points, estimateH, spentH, created (ms), done (ms|null),
//         history: [{ status, since (ms) }] (status changes, oldest first; may be empty) }

const DAY = 864e5;
const WEEK = 7 * DAY;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const round1 = (n) => Math.round(n * 10) / 10;
const fmt = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export const GROUPS = ['To do', 'In progress', 'Review / QA', 'Done'];
export function groupOf(status, cat) {
  if (cat === 'done') return 'Done';
  if (cat === 'new') return 'To do';
  return /review|qa|test|verif|uat|approv/i.test(status || '') ? 'Review / QA' : 'In progress';
}

function startOfWeek(ms) {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - day * DAY;
}

function pct(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

// Status (and group) an item was in at time t, from its history.
function statusAt(item, t, catOf) {
  if (item.created > t) return null;
  if (item.done && item.done <= t) return { status: 'Done', group: 'Done' };
  let st = null;
  for (const h of item.history) {
    if (h.since <= t) st = h.status;
    else break;
  }
  if (!st) st = item.history[0]?.status || (item.done ? 'To do' : item.status);
  const cat = catOf(st);
  if (cat === 'done') return { status: st, group: 'Done' };
  return { status: st, group: groupOf(st, cat) };
}

function startedAt(item, catOf) {
  const h = item.history.find((x) => catOf(x.status) === 'indeterminate');
  return h ? h.since : null;
}

export function buildKanbanReport(project, data, { now = new Date(), weeks = 4 } = {}) {
  const nowMs = now.getTime();
  const items = data.items || [];
  const statusCat = {};
  for (const s of data.statuses || []) statusCat[s.name.toLowerCase()] = s.cat;
  for (const i of items) statusCat[i.status.toLowerCase()] = statusCat[i.status.toLowerCase()] || i.cat;
  const catOf = (name) => statusCat[(name || '').toLowerCase()] || 'indeterminate';

  const periodStart = nowMs - weeks * WEEK;
  const prevStart = periodStart - weeks * WEEK;
  const open = items.filter((i) => i.cat !== 'done');
  const doneInPeriod = items.filter((i) => i.cat === 'done' && i.done && i.done >= periodStart);
  const donePrev = items.filter((i) => i.cat === 'done' && i.done && i.done >= prevStart && i.done < periodStart);
  const createdInPeriod = items.filter((i) => i.created >= periodStart);
  const isBug = (i) => /bug|defect/i.test(i.type);

  // Weekly throughput and created vs completed, last 12 weeks.
  const thisWeek = startOfWeek(nowMs);
  const weeksList = Array.from({ length: 12 }, (_, k) => thisWeek - (11 - k) * WEEK);
  const weekly = weeksList.map((w) => ({
    label: fmt(w),
    start: iso(w),
    done: items.filter((i) => i.done && i.cat === 'done' && i.done >= w && i.done < w + WEEK).length,
    created: items.filter((i) => i.created >= w && i.created < w + WEEK).length,
  }));
  const fullWeeks = weekly.slice(0, -1); // current week is partial
  const avgThroughput = fullWeeks.length ? round1(fullWeeks.slice(-weeks).reduce((s, w) => s + w.done, 0) / Math.min(weeks, fullWeeks.length)) : 0;

  // Cycle time: first move into an in-progress status -> done. Falls back to created -> done.
  const cycles = doneInPeriod.map((i) => {
    const st = startedAt(i, catOf);
    const from = st && st <= i.done ? st : i.created;
    return { key: i.key, url: i.url, summary: i.summary, done: iso(i.done), days: round1((i.done - from) / DAY), lead: !st };
  }).filter((c) => c.days >= 0);
  const cycleSorted = cycles.map((c) => c.days).sort((a, b) => a - b);
  const median = pct(cycleSorted, 50);
  const p85 = pct(cycleSorted, 85);

  // Work item age: started, not done.
  const aging = open
    .map((i) => {
      const st = startedAt(i, catOf);
      if (!st && i.cat !== 'indeterminate') return null;
      const since = st || i.created;
      return { key: i.key, url: i.url, summary: i.summary, status: i.status, group: groupOf(i.status, i.cat), assignee: i.assignee, ageDays: round1((nowMs - since) / DAY) };
    })
    .filter(Boolean)
    .sort((a, b) => b.ageDays - a.ageDays)
    .map((a) => ({ ...a, over: p85 !== null && a.ageDays > p85 }));

  // Cumulative flow over the period (daily, by status group).
  const days = [];
  for (let t = Date.UTC(new Date(periodStart).getUTCFullYear(), new Date(periodStart).getUTCMonth(), new Date(periodStart).getUTCDate()) + DAY - 1; t <= nowMs + DAY; t += DAY) days.push(Math.min(t, nowMs));
  const cfdItems = items.filter((i) => !(i.cat === 'done' && i.done && i.done < periodStart));
  const cfd = {
    days: days.map(iso),
    series: GROUPS.map((g) => ({ name: g, values: days.map((t) => cfdItems.filter((i) => statusAt(i, t, catOf)?.group === g).length) })),
  };

  // WIP now.
  const wipItems = open.filter((i) => i.cat === 'indeterminate');
  const byStatus = {};
  for (const i of open) {
    byStatus[i.status] = byStatus[i.status] || { name: i.status, cat: i.cat, group: groupOf(i.status, i.cat), count: 0 };
    byStatus[i.status].count++;
  }
  const order = { indeterminate: 0, new: 1 };
  const wipByStatus = Object.values(byStatus).sort((a, b) => order[a.cat] - order[b.cat] || b.count - a.count);
  const byPerson = {};
  for (const i of wipItems) byPerson[i.assignee] = (byPerson[i.assignee] || 0) + 1;
  const wipByPerson = Object.entries(byPerson).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);

  // Average time in each status (from history), for open + recently done items.
  const tis = {};
  for (const i of [...open, ...doneInPeriod]) {
    const end = i.done && i.cat === 'done' ? i.done : nowMs;
    const seen = new Set();
    i.history.forEach((h, k) => {
      if (catOf(h.status) === 'done') return;
      const until = Math.min(i.history[k + 1]?.since ?? end, end);
      if (until <= h.since) return;
      const key = h.status.toLowerCase();
      tis[key] = tis[key] || { name: h.status, cat: catOf(h.status), ms: 0, n: 0 };
      tis[key].ms += until - h.since;
      if (!seen.has(key)) { tis[key].n++; seen.add(key); }
    });
  }
  const timeInStatus = Object.values(tis).map((t) => ({ name: t.name, cat: t.cat, avgDays: round1(t.ms / t.n / DAY), items: t.n })).sort((a, b) => (order[a.cat] ?? 2) - (order[b.cat] ?? 2) || b.avgDays - a.avgDays);

  // Feature-wise estimated vs actual over open + done-in-period work.
  const scope = [...open, ...doneInPeriod];
  const useHours = scope.some((i) => i.spentH > 0);
  const usePoints = !useHours && scope.some((i) => typeof i.points === 'number');
  const fmap = {};
  for (const i of scope) {
    const name = i.epic || 'No epic';
    const g = (fmap[name] = fmap[name] || { name, estimated: 0, actual: 0, issues: 0, done: 0, unestimated: 0 });
    g.issues++;
    const isDone = i.cat === 'done';
    if (isDone) g.done++;
    if (useHours) { g.estimated += i.estimateH || 0; g.actual += i.spentH || 0; if (!i.estimateH) g.unestimated++; }
    else if (usePoints) { if (typeof i.points === 'number') { g.estimated += i.points; if (isDone) g.actual += i.points; } else g.unestimated++; }
    else { g.estimated++; if (isDone) g.actual++; }
  }
  const features = Object.values(fmap).map((g) => ({ ...g, estimated: round1(g.estimated), actual: round1(g.actual) }))
    .sort((a, b) => (a.name === 'No epic') - (b.name === 'No epic') || b.estimated - a.estimated).slice(0, 8);
  const featureMode = useHours ? 'hours' : usePoints ? 'points' : 'issues';

  // Bugs by month (last 5).
  const months = Array.from({ length: 5 }, (_, k) => { const d = new Date(nowMs); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (4 - k), 1)); });
  const bugsByMonth = months.map((m) => {
    const key = m.toISOString().slice(0, 7);
    return {
      label: m.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }),
      created: items.filter((i) => isBug(i) && iso(i.created).slice(0, 7) === key).length,
      resolved: items.filter((i) => isBug(i) && i.done && i.cat === 'done' && iso(i.done).slice(0, 7) === key).length,
    };
  });

  // Issue list: open + done in period.
  const catOrder = { indeterminate: 0, new: 1, done: 2 };
  const list = [...open, ...doneInPeriod]
    .sort((a, b) => catOrder[a.cat] - catOrder[b.cat] || (b.done || 0) - (a.done || 0))
    .map((i) => ({ key: i.key, url: i.url, summary: i.summary, type: i.type, status: i.status, cat: i.cat, assignee: i.assignee, epic: i.epic || '', points: typeof i.points === 'number' ? i.points : null, parentKey: i.parentKey || '', parentSummary: i.parentSummary || '', done: i.done ? iso(i.done) : '' }));
  const typeCount = {};
  for (const i of list) typeCount[i.type] = (typeCount[i.type] || 0) + 1;

  const kpis = {
    throughput: doneInPeriod.length,
    throughputPrev: donePrev.length,
    avgThroughput,
    wip: wipItems.length,
    open: open.length,
    created: createdInPeriod.length,
    cycleMedian: median,
    cycleP85: p85,
    agingOver: aging.filter((a) => a.over).length,
    inReview: open.filter((i) => groupOf(i.status, i.cat) === 'Review / QA').length,
    openBugs: open.filter(isBug).length,
    bugsClosed: doneInPeriod.filter(isBug).length,
    subtasks: list.filter((i) => i.parentKey).length,
  };

  const period = { weeks, start: iso(periodStart), end: iso(nowMs) };
  return {
    mode: 'kanban',
    source: data.source || 'clickup',
    project,
    generatedAt: now.toISOString(),
    period,
    kpis,
    weekly,
    cfd,
    cycle: { items: cycles.sort((a, b) => a.done.localeCompare(b.done)), median, p85, leadFallback: cycles.filter((c) => c.lead).length },
    aging: aging.slice(0, 15),
    wipByStatus,
    wipByPerson,
    timeInStatus,
    types: Object.entries(typeCount).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    issues: list,
    features,
    featureMode,
    bugsByMonth,
    bugTotals: { created: bugsByMonth.reduce((s, m) => s + m.created, 0), resolved: bugsByMonth.reduce((s, m) => s + m.resolved, 0) },
    headline: kanbanHeadline(project, kpis, weeks),
    lede: kanbanLede(kpis, weeks),
    fixes: kanbanFixes(kpis, aging, weekly, p85),
    email: kanbanEmail(project, period, kpis, doneInPeriod, open, aging, catOf),
  };
}

function kanbanHeadline(p, k, weeks) {
  const span = weeks === 1 ? 'this week' : `in the last ${weeks} weeks`;
  return `${p.name} finished ${k.throughput} item${k.throughput === 1 ? '' : 's'} ${span}${k.cycleMedian !== null ? `, taking ${k.cycleMedian} days each (median)` : ''}`;
}

function kanbanLede(k, weeks) {
  const parts = [];
  const diff = k.throughput - k.throughputPrev;
  parts.push(`${diff === 0 ? 'Same as' : `${Math.abs(diff)} ${diff > 0 ? 'more' : 'fewer'} than`} the previous ${weeks} weeks (${k.throughputPrev}).`);
  parts.push(`${k.wip} item${k.wip === 1 ? ' is' : 's are'} in progress now${k.inReview ? `, ${k.inReview} of them in review or QA` : ''}.`);
  if (k.agingOver) parts.push(`${k.agingOver} ${k.agingOver === 1 ? 'has' : 'have'} been open longer than 85% of recently finished work.`);
  if (k.created > k.throughput) parts.push(`${k.created} new items came in, more than were finished, so the backlog is growing.`);
  return parts.join(' ');
}

function kanbanFixes(k, aging, weekly, p85) {
  const out = [];
  if (k.agingOver) out.push({ title: 'Unstick the oldest work', body: `${k.agingOver} in-progress item${k.agingOver === 1 ? ' is' : 's are'} older than ${p85} days (the 85th percentile cycle time), led by ${aging[0].key}. Swarm on them or split them before starting anything new.` });
  if (k.inReview >= 3) out.push({ title: 'Clear the review queue', body: `${k.inReview} items are waiting in review or QA. Finishing these is the fastest way to raise throughput.` });
  const weeksOfWip = k.avgThroughput ? Math.round((k.wip / k.avgThroughput) * 10) / 10 : null;
  if (weeksOfWip !== null && weeksOfWip > 2) out.push({ title: 'Limit work in progress', body: `${k.wip} items are in progress, about ${weeksOfWip} weeks of work at the current pace of ${k.avgThroughput}/week. Set a WIP limit per column so items finish faster.` });
  if (k.created > k.throughput * 1.2 && k.created - k.throughput >= 3) out.push({ title: 'Watch the intake', body: `${k.created} items were added but ${k.throughput} finished. Prioritise or park lower-value requests so the board doesn't keep growing.` });
  if (k.openBugs >= 5) out.push({ title: 'Schedule bug fixing', body: `${k.openBugs} bugs are open. Reserve capacity for them each week.` });
  return out.slice(0, 4);
}

function kanbanEmail(p, period, k, done, open, aging, catOf) {
  const d = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const subject = `${p.name} update - ${d(period.start)} to ${d(period.end)}`;
  const byEpic = {};
  for (const i of done) (byEpic[i.epic || 'Other improvements'] = byEpic[i.epic || 'Other improvements'] || []).push(i);
  const L = ['Hi all,', '', `Here is the ${p.name} update for ${d(period.start)} – ${d(period.end)}.`, '', 'Delivered'];
  if (!done.length) L.push('- Nothing was completed in this period.');
  for (const [epic, its] of Object.entries(byEpic)) { L.push(epic); its.forEach((i) => L.push(`- ${i.key}: ${i.summary}`)); }
  L.push('', 'Metrics');
  L.push(`- Items completed: ${k.throughput} (previous period: ${k.throughputPrev})`);
  if (k.cycleMedian !== null) L.push(`- Cycle time: ${k.cycleMedian} days median, 85% within ${k.cycleP85} days`);
  L.push(`- Work in progress: ${k.wip}`, `- New items added: ${k.created}`);
  const inFlight = open.filter((i) => i.cat === 'indeterminate');
  L.push('', 'In progress');
  if (!inFlight.length) L.push('- Nothing in progress.');
  inFlight.slice(0, 15).forEach((i) => L.push(`- ${i.key}: ${i.summary} (${i.status})`));
  const stuck = aging.filter((a) => a.over);
  if (stuck.length) { L.push('', 'Needs attention'); stuck.slice(0, 8).forEach((a) => L.push(`- ${a.key}: ${a.summary} (${a.status}, ${a.ageDays} days)`)); }
  L.push('', 'Coming next', '- [Add the priorities for the next period]', '', 'Thanks,');
  return { subject, body: L.join('\n') };
}
