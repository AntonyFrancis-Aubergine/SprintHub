import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJiraUrl } from '../lib/url.js';
import { gatherRaw, buildReport } from '../lib/report.js';
import { jiraClient } from '../lib/jira.js';
import { fakeJira } from './fake-jira.js';

test('parses common Jira links', () => {
  assert.deepEqual(parseJiraUrl('https://clockifyreports.atlassian.net/jira/software/projects/CR/boards/2'), { site: 'clockifyreports.atlassian.net', projectKey: 'CR', boardId: 2 });
  assert.deepEqual(parseJiraUrl('https://acme.atlassian.net/jira/software/c/projects/ab/boards/14/backlog?x=1'), { site: 'acme.atlassian.net', projectKey: 'AB', boardId: 14 });
  assert.deepEqual(parseJiraUrl('https://acme.atlassian.net/secure/RapidBoard.jspa?rapidView=7&projectKey=FPE'), { site: 'acme.atlassian.net', projectKey: 'FPE', boardId: 7 });
  assert.deepEqual(parseJiraUrl('https://acme.atlassian.net/browse/CUB-123'), { site: 'acme.atlassian.net', projectKey: 'CUB', boardId: null });
  assert.throws(() => parseJiraUrl('https://example.com/boards/2'), /Jira Cloud/);
  assert.throws(() => parseJiraUrl('not a url'), /link/);
  assert.throws(() => parseJiraUrl('https://acme.atlassian.net/wiki/spaces'), /project or board/);
});

test('builds a sprint report from Jira data', async () => {
  const jira = jiraClient({ site: 'clockifyreports.atlassian.net', email: 'a@b.co', token: 't', fetchImpl: fakeJira() });
  const project = { id: 'clockifyreports-2', name: 'Nexus', site: 'clockifyreports.atlassian.net', projectKey: 'CR', boardId: 2, pointsField: 'customfield_10031' };
  const raw = await gatherRaw(jira, project, null);
  const r = buildReport(project, raw, new Date('2026-11-27T06:00:00Z'));

  assert.equal(r.sprint.name, 'CR Sprint 72');
  assert.equal(r.kpis.issuesTotal, 6);
  assert.equal(r.kpis.issuesDone, 2);
  assert.equal(r.kpis.pointsDone, 6);
  assert.equal(r.kpis.pointsTotal, 8);
  assert.equal(r.kpis.carryOver, 4);
  assert.equal(r.kpis.inReview, 3);
  assert.equal(r.kpis.openBugs, 3);
  assert.equal(r.kpis.unestimated, 3);
  assert.equal(r.kpis.avg3, 50);
  assert.equal(r.history.length, 2);
  assert.deepEqual(r.history.map((h) => [h.committed, h.completed, h.added]), [[18, 50, 1], [5, 6, 1]]);
  assert.equal(r.bugTotals.created, 3);
  assert.equal(r.bugTotals.resolved, 1);
  assert.equal(r.featureMode, 'points');
  assert.deepEqual(r.features.map((f) => [f.name, f.estimated, f.actual, f.issues, f.done]), [['Growth Hive', 5, 3, 2, 1], ['No epic', 3, 0, 2, 0]]);
  assert.deepEqual(r.releases.map((x) => x.name), ['8.0.0', '8.1.0', '8.1.1']);
  assert.equal(r.medianCadence, 17);
  assert.match(r.headline, /CR Sprint 72 is at 6 of 8 estimated points and 2 of 6 issues done/);
  assert.ok(r.fixes.some((f) => /review/i.test(f.title)));
  assert.equal(r.sprints[0].name, 'CR Sprint 72');
});

test('reports bad credentials clearly', async () => {
  const jira = jiraClient({ site: 'x.atlassian.net', email: 'a', token: 'b', fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }) });
  await assert.rejects(jira.myself(), /rejected the credentials/);
});
