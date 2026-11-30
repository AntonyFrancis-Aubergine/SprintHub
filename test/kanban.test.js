import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildKanbanReport, groupOf } from '../lib/kanban.js';
import { clickupClient, gatherClickUp, gatherClickUpKanban } from '../lib/clickup.js';

const T = (s) => Date.parse(s + 'T06:00:00Z');
const NOW = new Date('2026-11-30T06:00:00Z'); // Monday

const item = (key, status, cat, created, done, history = [], extra = {}) => ({
  key, url: `https://app.clickup.com/t/${key}`, summary: `${key} summary`, type: 'Task', status, cat, assignee: 'Dev', epic: '',
  points: null, estimateH: 0, spentH: 0, created: T(created), done: done ? T(done) : null,
  history: history.map(([st, at]) => ({ status: st, since: T(at) })), ...extra,
});

const statuses = [{ name: 'to do', cat: 'new' }, { name: 'in progress', cat: 'indeterminate' }, { name: 'in review', cat: 'indeterminate' }, { name: 'complete', cat: 'done' }];

const items = [
  // finished in the last 4 weeks
  item('d1', 'complete', 'done', '2026-11-02', '2026-11-12', [['to do', '2026-11-02'], ['in progress', '2026-11-09'], ['complete', '2026-11-12']], { epic: 'Badges', estimateH: 4, spentH: 6 }),
  item('d2', 'complete', 'done', '2026-11-10', '2026-11-20', [['to do', '2026-11-10'], ['in progress', '2026-11-15'], ['in review', '2026-11-18'], ['complete', '2026-11-20']], { epic: 'Badges', estimateH: 2, spentH: 1 }),
  item('d3', 'complete', 'done', '2026-11-20', '2026-11-26', [], { type: 'Bug' }), // no history -> lead time
  // finished in the previous 4 weeks
  item('p1', 'complete', 'done', '2026-10-01', '2026-10-20', [['in progress', '2026-10-10'], ['complete', '2026-10-20']]),
  // open
  item('o1', 'in progress', 'indeterminate', '2026-10-01', null, [['to do', '2026-10-01'], ['in progress', '2026-10-15']]),
  item('o2', 'in review', 'indeterminate', '2026-11-20', null, [['to do', '2026-11-20'], ['in progress', '2026-11-24'], ['in review', '2026-11-27']], { parentKey: 'd2', parentSummary: 'd2 summary' }),
  item('o3', 'to do', 'new', '2026-11-25', null, [['to do', '2026-11-25']], { type: 'Bug' }),
];

test('status groups', () => {
  assert.equal(groupOf('IN QA', 'indeterminate'), 'Review / QA');
  assert.equal(groupOf('in progress', 'indeterminate'), 'In progress');
  assert.equal(groupOf('backlog', 'new'), 'To do');
});

test('builds a kanban flow report', () => {
  const r = buildKanbanReport({ id: 'p', name: 'Cubii' }, { source: 'clickup', items, statuses }, { now: NOW, weeks: 4 });
  assert.equal(r.mode, 'kanban');
  assert.equal(r.kpis.throughput, 3);
  assert.equal(r.kpis.throughputPrev, 1);
  assert.equal(r.kpis.wip, 2);
  assert.equal(r.kpis.inReview, 1);
  assert.equal(r.kpis.openBugs, 1);
  assert.equal(r.kpis.created, 5); // d1 d2 d3 o2 o3 (window starts 2 Nov 06:00)
  // cycle: d1 3d, d2 5d, d3 lead 6d
  assert.deepEqual(r.cycle.items.map((c) => [c.key, c.days, c.lead]), [['d1', 3, false], ['d2', 5, false], ['d3', 6, true]]);
  assert.equal(r.cycle.median, 5);
  assert.equal(r.cycle.p85, 6);
  // aging: o1 started 15 Oct (46d, over p85), o2 started 24 Nov (6d, not over)
  assert.deepEqual(r.aging.map((a) => [a.key, a.ageDays, a.over]), [['o1', 46, true], ['o2', 6, false]]);
  assert.equal(r.kpis.agingOver, 1);
  // weekly: 12 weeks, last is current (30 Nov)
  assert.equal(r.weekly.length, 12);
  assert.equal(r.weekly.at(-1).start, '2026-11-30');
  assert.equal(r.weekly.find((w) => w.start === '2026-11-09').done, 1);
  assert.equal(r.weekly.find((w) => w.start === '2026-11-23').done, 1);
  // CFD: last day counts
  const last = Object.fromEntries(r.cfd.series.map((s) => [s.name, s.values.at(-1)]));
  assert.deepEqual(last, { 'To do': 1, 'In progress': 1, 'Review / QA': 1, Done: 3 });
  // features in hours (time tracked)
  assert.equal(r.featureMode, 'hours');
  assert.deepEqual(r.features[0], { name: 'Badges', estimated: 6, actual: 7, issues: 2, done: 2, unestimated: 0 });
  // list: open first, includes subtask marker
  assert.equal(r.issues[0].cat, 'indeterminate');
  assert.equal(r.issues.find((i) => i.key === 'o2').parentKey, 'd2');
  assert.match(r.headline, /Cubii finished 3 items in the last 4 weeks, taking 5 days each \(median\)/);
  assert.ok(r.fixes.some((f) => /oldest/.test(f.title)));
  assert.match(r.email.subject, /^Cubii update - 2 Nov to 30 Nov$/);
  assert.match(r.email.body, /Badges\n- d1: d1 summary\n- d2: d2 summary/);
  assert.match(r.email.body, /Needs attention\n- o1/);
});

test('ClickUp folder without sprint dates switches to kanban', async () => {
  const D = (s) => String(T(s));
  const task = (id, st, type, created, done, extra = {}) => ({ id, name: id + ' task', status: { status: st, type }, date_created: D(created), date_done: done ? D(done) : null, date_closed: done ? D(done) : null, assignees: [], tags: [], url: `https://app.clickup.com/t/${id}`, ...extra });
  const tasks = [task('k1', 'complete', 'closed', '2026-11-03', '2026-11-20'), task('k2', 'in progress', 'custom', '2026-11-10', null), task('k3', 'to do', 'open', '2026-11-25', null)];
  const routes = {
    '/folder/90200/list': { lists: [{ id: '801', name: 'Board' }] },
    '/list/801': { id: '801', name: 'Board', statuses: [{ status: 'to do', type: 'open' }, { status: 'in progress', type: 'custom' }, { status: 'complete', type: 'closed' }] },
    '/list/801/task': (q) => ({ tasks: q.get('include_closed') === 'false' ? tasks.filter((t) => !t.date_done) : tasks, last_page: true }),
    '/task/bulk_time_in_status/task_ids': {
      k1: { status_history: [{ status: 'to do', total_time: { since: D('2026-11-03') } }, { status: 'in progress', total_time: { since: D('2026-11-16') } }, { status: 'complete', total_time: { since: D('2026-11-20') } }] },
      k2: { status_history: [{ status: 'to do', total_time: { since: D('2026-11-10') } }, { status: 'in progress', total_time: { since: D('2026-11-12') } }] },
    },
  };
  const fetchImpl = async (url) => {
    const u = new URL(url);
    const r = routes[u.pathname.replace('/api/v2', '')];
    if (!r) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => (typeof r === 'function' ? r(u.searchParams) : r) };
  };
  const cu = clickupClient({ token: 'pk', fetchImpl });
  const project = { id: 'clickup-90200', name: 'Chronus', source: 'clickup', folderId: '90200' };
  assert.deepEqual(await gatherClickUp(cu, project, null, NOW), { kanban: true });
  const data = await gatherClickUpKanban(cu, project, { now: NOW });
  assert.equal(data.items.length, 3);
  const r = buildKanbanReport(project, data, { now: NOW, weeks: 4 });
  assert.equal(r.kpis.throughput, 1);
  assert.equal(r.cycle.median, 4); // in progress 16 Nov -> done 20 Nov
  assert.equal(r.aging[0].key, 'k2');
  assert.equal(r.aging[0].ageDays, 18);
});
