import assert from 'node:assert/strict';

// A fake Jira that serves just enough for one board with two sprints.
export function fakeJira() {
  const sprints = [
    { id: 71, name: 'CR Sprint 71', state: 'closed', startDate: '2026-10-26T14:17:12Z', endDate: '2026-11-06T16:33:00Z', originBoardId: 2 },
    { id: 72, name: 'CR Sprint 72', state: 'active', startDate: '2026-11-16T04:30:41Z', endDate: '2026-11-27T12:30:00Z', originBoardId: 2, goal: '' },
    { id: 73, name: 'CR Sprint 73', state: 'future', originBoardId: 2 },
  ];
  const issue = (key, type, status, cat, pts, created, resolved, epic) => ({
    key,
    fields: {
      summary: key + ' summary', issuetype: { name: type }, status: { name: status, statusCategory: { key: cat } },
      customfield_10031: pts, created: created + 'T10:00:00.000+0530', resolutiondate: resolved ? resolved + 'T10:00:00.000+0530' : null,
      parent: epic ? { fields: { summary: epic, issuetype: { hierarchyLevel: 1 } } } : undefined,
      closedSprints: key === 'CR-3' ? [{ id: 70 }, { id: 71 }] : key === 'CR-5' ? [{ id: 71 }] : [],
    },
  });
  const routes = {
    '/rest/agile/1.0/board/2/sprint': { values: sprints, isLast: true },
    '/rest/api/3/myself': { displayName: 'Antony Francis' },
    '/rest/agile/1.0/board/5': { id: 5, name: 'Cubii-Kanban', type: 'kanban', location: { projectKey: 'CUB', projectName: 'Cubii' } },
    '/rest/agile/1.0/board/5/configuration': { estimation: { type: 'none' } },
    '/rest/agile/1.0/board/5/issue': (q) => {
      assert.match(q.get('jql'), /statusCategory != Done OR resolved >= -\d+d/);
      assert.equal(q.get('expand'), 'changelog');
      return { isLast: true, issues: [
        { key: 'CUB-1', fields: { summary: 'Checkout fix', issuetype: { name: 'Bug' }, status: { name: 'Done', statusCategory: { key: 'done' } }, assignee: { displayName: 'Rahul' }, created: '2026-11-20T10:00:00.000+0530', resolutiondate: '2026-11-27T10:00:00.000+0530', parent: { key: 'CUB-9', fields: { summary: 'Payments', issuetype: { name: 'Epic', hierarchyLevel: 1 } } } },
          changelog: { histories: [
            { created: '2026-11-24T10:00:00.000+0530', items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }] },
            { created: '2026-11-27T10:00:00.000+0530', items: [{ field: 'status', fromString: 'In Progress', toString: 'Done' }] },
          ] } },
        { key: 'CUB-2', fields: { summary: 'Onboarding copy', issuetype: { name: 'Task' }, status: { name: 'In Review', statusCategory: { key: 'indeterminate' } }, assignee: { displayName: 'Rahul' }, created: '2026-11-01T10:00:00.000+0530' },
          changelog: { histories: [{ created: '2026-11-10T10:00:00.000+0530', items: [{ field: 'status', fromString: 'To Do', toString: 'In Review' }] }] } },
      ] };
    },
    '/rest/agile/1.0/board/2': { id: 2, name: 'Nexus- Operations Portal', type: 'scrum', location: { projectKey: 'CR', projectName: 'Nexus Operations Portal' } },
    '/rest/agile/1.0/board/2/configuration': { estimation: { type: 'field', field: { fieldId: 'customfield_10031' } } },
    '/rest/agile/1.0/sprint/72/issue': { issues: [
      issue('CR-1', 'Task', 'Done', 'done', 3, '2026-11-10', '2026-11-23', 'Growth Hive'),
      issue('CR-2', 'Task', 'Done', 'done', 3, '2026-11-19', '2026-11-23'),
      issue('CR-3', 'Bug', 'In Review', 'indeterminate', null, '2026-10-12', null),
      issue('CR-4', 'Bug', 'In Review', 'indeterminate', null, '2026-11-16', null),
      issue('CR-5', 'Task', 'To Do', 'new', 2, '2026-11-17', null),
      issue('CR-6', 'Bug', 'In Review', 'indeterminate', null, '2026-11-18', null),
    ], isLast: true, total: 6 },
    '/rest/greenhopper/1.0/rapid/charts/velocity': { velocityStatEntries: { 71: { estimated: { value: 18 }, completed: { value: 50 } } } },
    '/rest/greenhopper/1.0/rapid/charts/sprintreport': (q) => q.get('sprintId') === '71'
      ? { contents: { completedIssues: Array(34).fill({ key: 'x' }), issuesNotCompletedInCurrentSprint: [{}, {}], puntedIssues: [], issueKeysAddedDuringSprint: { a: 1 } } }
      : { contents: { completedIssues: [{ key: 'CR-1', estimateStatistic: { statFieldValue: { value: 3 } } }, { key: 'CR-2', estimateStatistic: { statFieldValue: { value: 3 } } }], issuesNotCompletedInCurrentSprint: [{ key: 'CR-5', estimateStatistic: { statFieldValue: { value: 2 } } }], puntedIssues: [], issueKeysAddedDuringSprint: { 'CR-2': true }, completedIssuesEstimateSum: { value: 6 } } },
    '/rest/api/3/status': [{ name: 'To Do', statusCategory: { key: 'new' } }, { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, { name: 'In Review', statusCategory: { key: 'indeterminate' } }, { name: 'Done', statusCategory: { key: 'done' } }],
    '/rest/api/3/search/jql': (q) => q.get('jql').startsWith('sprint = ') ? { issues: [
        { key: 'CR-1', fields: { created: '2026-11-10T10:00:00.000+0530', resolutiondate: '2026-11-23T10:00:00.000+0530', status: { name: 'Done', statusCategory: { key: 'done' } } },
          changelog: { histories: [
            { created: '2026-11-17T10:00:00.000+0530', items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }] },
            { created: '2026-11-20T10:00:00.000+0530', items: [{ field: 'status', fromString: 'In Progress', toString: 'In Review' }] },
            { created: '2026-11-23T10:00:00.000+0530', items: [{ field: 'status', fromString: 'In Review', toString: 'Done' }] },
          ] } },
        { key: 'CR-3', fields: { created: '2026-10-12T10:00:00.000+0530', status: { name: 'In Review', statusCategory: { key: 'indeterminate' } } },
          changelog: { histories: [{ created: '2026-11-17T10:00:00.000+0530', items: [{ field: 'status', fromString: 'To Do', toString: 'In Review' }] }] } },
      ] }
      : q.get('jql').includes('Bug')
      ? { issues: [{ fields: { created: '2026-10-12T10:00:00.000+0530' } }, { fields: { created: '2026-11-16T10:00:00.000+0530' } }, { fields: { created: '2026-09-01T10:00:00.000+0530', resolutiondate: '2026-09-29T10:00:00.000+0530' } }] }
      : { issues: [
          { fields: { parent: { fields: { summary: 'Growth Hive', issuetype: { hierarchyLevel: 1 } } }, status: { statusCategory: { key: 'done' } }, customfield_10031: 3 } },
          { fields: { parent: { fields: { summary: 'Growth Hive', issuetype: { hierarchyLevel: 1 } } }, status: { statusCategory: { key: 'new' } }, customfield_10031: 2 } },
          { fields: { status: { statusCategory: { key: 'new' } }, customfield_10031: 3 } },
          { fields: { status: { statusCategory: { key: 'indeterminate' } } } },
        ] },
    '/rest/api/3/project/CR/versions': [
      { name: '8.0.0', releaseDate: '2026-11-06', released: true },
      { name: '8.1.0', releaseDate: '2026-11-23', released: true },
      { name: '8.1.1', released: false },
      { name: 'Not for Release', released: false },
    ],
  };
  return async (url, opts) => {
    assert.match(opts.headers.Authorization, /^Basic /);
    const u = new URL(url);
    const r = routes[u.pathname];
    if (!r) return { ok: false, status: 404, json: async () => ({ errorMessages: ['nope ' + u.pathname] }) };
    const body = typeof r === 'function' ? r(u.searchParams) : r;
    return { ok: true, status: 200, json: async () => body };
  };
}

