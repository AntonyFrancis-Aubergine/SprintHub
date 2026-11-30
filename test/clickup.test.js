import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseClickUpUrl, clickupClient, resolveClickUp, gatherClickUp } from '../lib/clickup.js';
import { buildReport } from '../lib/report.js';
import { fakeClickUp } from './fake-clickup.js';

const D = (s) => String(Date.parse(s + 'T05:00:00Z'));

test('parses ClickUp links', () => {
  assert.equal(parseClickUpUrl('https://clockifyreports.atlassian.net/jira/software/projects/CR/boards/2'), null);
  assert.deepEqual(parseClickUpUrl('https://app.clickup.com/9012345/v/f/90110/90100'), { source: 'clickup', teamId: '9012345', folderId: '90110', listId: null, spaceId: null, taskId: null });
  assert.equal(parseClickUpUrl('https://app.clickup.com/9012345/v/l/li/901234567').listId, '901234567');
  assert.equal(parseClickUpUrl('https://app.clickup.com/9012345/v/b/6-901234567-2').listId, '901234567');
  assert.equal(parseClickUpUrl('https://app.clickup.com/9012345/v/b/5-90110-2').folderId, '90110');
  assert.equal(parseClickUpUrl('https://app.clickup.com/9012345/v/s/90100').spaceId, '90100');
  assert.equal(parseClickUpUrl('https://app.clickup.com/t/86abc123').taskId, '86abc123');
  assert.throws(() => parseClickUpUrl('https://app.clickup.com/9012345/home'), /Folder, List or Space/);
});

test('builds a sprint report from a ClickUp sprint folder', async () => {
  const cu = clickupClient({ token: 'pk_test', fetchImpl: fakeClickUp() });
  const target = await resolveClickUp(cu, parseClickUpUrl('https://app.clickup.com/9012345/v/l/li/701'));
  assert.equal(target.folderId, '90110');
  assert.equal(target.name, 'Sprint Folder');

  const project = { id: 'clickup-90110', source: 'clickup', name: 'Cubii', site: 'app.clickup.com', teamId: '9012345', folderId: '90110' };
  const raw = await gatherClickUp(cu, project, null, new Date('2026-11-27T06:00:00Z'));
  assert.equal(raw.pointsField, 'points');
  const r = buildReport({ ...project, pointsField: raw.pointsField }, raw, new Date('2026-11-27T06:00:00Z'));

  assert.equal(r.source, 'clickup');
  assert.equal(r.sprint.name, 'Sprint 2 (11/16 - 11/27)');
  assert.equal(r.nextSprint.name, 'Sprint 3');
  assert.equal(r.kpis.issuesTotal, 4);
  assert.equal(r.kpis.issuesDone, 1);
  assert.equal(r.kpis.pointsDone, 3);
  assert.equal(r.kpis.pointsTotal, 6);
  const sub = r.issues.find((i) => i.key === 'b1s');
  assert.ok(sub, 'subtasks are fetched');
  assert.equal(sub.parentKey, 'b1');
  assert.equal(sub.parentSummary, 'Stats tab');
  assert.equal(sub.epic, 'Growth Hive'); // inherits parent's Epic field
  assert.equal(r.kpis.openBugs, 1);
  assert.deepEqual(r.history.map((h) => [h.committed, h.completed, h.added]), [[8, 5, 0], [3, 3, 3]]);
  assert.deepEqual(r.carryAging.map((c) => [c.key, c.sprints]), [['a2', 2]]);
  assert.equal(r.issues.find((i) => i.key === 'b1').epic, 'Growth Hive');
  assert.equal(r.issues.find((i) => i.key === 'a2').epic, 'Badges');
  assert.equal(r.issues[0].url.startsWith('https://app.clickup.com/t/'), true);
  assert.equal(r.flow.cycle.count, 1);
  assert.equal(r.flow.cycle.median, 4); // in progress 19 Nov -> done 23 Nov
  assert.equal(r.releases.length, 0);
  assert.match(r.email.subject, /^Sprint 2 Summary/);
});
