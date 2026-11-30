import assert from 'node:assert/strict';

const D = (s) => String(Date.parse(s + 'T05:00:00Z'));

export function fakeClickUp() {
  const status = (s, type) => ({ status: s, type });
  const task = (id, name, st, type, points, created, done, extra = {}) => ({
    id, custom_id: null, name, status: status(st, type), points, date_created: D(created), date_done: done ? D(done) : null, date_closed: done ? D(done) : null,
    assignees: [{ username: 'Dev Harwani' }], tags: [], url: `https://app.clickup.com/t/${id}`, time_estimate: null, time_spent: null, custom_item_id: 0, ...extra,
  });
  const s1 = [task('a1', 'Login page', 'complete', 'closed', 5, '2026-10-20', '2026-10-30'), task('a2', 'Badge API', 'in progress', 'custom', 3, '2026-10-20', null), task('p1', 'Badges', 'complete', 'closed', null, '2026-10-01', '2026-10-30')];
  const s2 = [
    task('a2', 'Badge API', 'in review', 'custom', 3, '2026-10-20', null, { parent: 'p1' }),
    task('b1', 'Stats tab', 'complete', 'closed', 3, '2026-11-17', '2026-11-23', { custom_fields: [{ name: 'Epic', type: 'drop_down', value: 0, type_config: { options: [{ orderindex: 0, name: 'Growth Hive' }] } }] }),
    task('b2', 'Crash on save', 'to do', 'open', null, '2026-11-18', null, { tags: [{ name: 'bug' }] }),
    task('b1s', 'Stats tab: export CSV', 'to do', 'open', null, '2026-11-19', null, { parent: 'b1' }),
  ];
  const routes = {
    '/user': { user: { username: 'Antony Francis', email: 'antony@aubergine.co' } },
    '/team': { teams: [{ id: '9012345', name: 'Aubergine' }] },
    '/folder/90110': { id: '90110', name: 'Sprint Folder', space: { id: '90100' } },
    '/folder/90110/list': (q) => q.get('archived') === 'true' ? { lists: [] } : { lists: [
      { id: '701', name: 'Sprint 1 (10/26 - 11/6)', start_date: D('2026-10-26'), due_date: D('2026-11-06') },
      { id: '702', name: 'Sprint 2 (11/16 - 11/27)', start_date: D('2026-11-16'), due_date: D('2026-11-27') },
      { id: '703', name: 'Sprint 3', start_date: D('2026-11-30'), due_date: D('2026-12-11') },
    ] },
    '/list/701': { id: '701', name: 'Sprint 1', folder: { id: '90110', hidden: false }, space: { id: '90100' } },
    '/list/701/task': { tasks: s1, last_page: true },
    '/list/702/task': (q) => ({ tasks: q.get('subtasks') === 'true' ? s2 : s2.filter((t) => !t.parent || t.id === 'a2'), last_page: true }),
    '/list/703/task': { tasks: [], last_page: true },
    '/team/9012345/custom_item': { custom_items: [] },
    '/task/bulk_time_in_status/task_ids': {
      a2: { status_history: [{ status: 'to do', type: 'open', total_time: { since: D('2026-10-20') } }, { status: 'in progress', type: 'custom', total_time: { since: D('2026-10-27') } }, { status: 'in review', type: 'custom', total_time: { since: D('2026-11-20') } }] },
      b1: { status_history: [{ status: 'to do', type: 'open', total_time: { since: D('2026-11-17') } }, { status: 'in progress', type: 'custom', total_time: { since: D('2026-11-19') } }, { status: 'complete', type: 'closed', total_time: { since: D('2026-11-23') } }] },
    },
  };
  return async (url, opts) => {
    assert.equal(opts.headers.Authorization, 'pk_test');
    const u = new URL(url);
    const path = u.pathname.replace('/api/v2', '');
    const r = routes[path];
    if (!r) return { ok: false, status: 404, json: async () => ({ err: 'nope ' + path }) };
    return { ok: true, status: 200, json: async () => (typeof r === 'function' ? r(u.searchParams) : r) };
  };
}

