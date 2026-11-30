import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { GroupedBars, FeatureBars, ReleaseTimeline, StackedArea, CycleScatter } from '../components/Charts.jsx';
import { fmtDate, fmtTime, shortSprint, catClass } from '../components/util.js';

export default function Project({ id, sprintId, isAdmin }) {
  const [r, setR] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [showEmail, setShowEmail] = useState(false);
  const [weeks, setWeeks] = useState(4);

  const load = (refresh = false) => {
    setBusy(true); setErr('');
    return api.getReport(id, sprintId ? Number(sprintId) : null, refresh, weeks)
      .then(setR).catch((e) => setErr(e.message)).finally(() => setBusy(false));
  };
  useEffect(() => { setR(null); load(); }, [id, sprintId, weeks]);

  if (err && !r) return <div className="card"><p className="error">{err}</p><a href="#/">Back to projects</a></div>;
  if (!r) return <div className="card skeleton tall" aria-busy="true" />;
  if (r.empty) return <div className="card"><h1>{r.project.name}</h1><p className="muted">This board has no started sprints yet.</p></div>;

  if (r.mode === 'kanban') return <Kanban r={r} weeks={weeks} setWeeks={setWeeks} busy={busy} err={err} onRefresh={() => load(true)} showEmail={showEmail} setShowEmail={setShowEmail} />;

  const k = r.kpis, s = r.sprint, prev = r.prev;
  const cu = r.source === 'clickup';
  const unit = r.featureMode === 'hours' ? 'hours' : r.featureMode === 'points' ? 'points' : 'issues';

  return (
    <article>
      <div className="crumbs"><a href="#/">Projects</a> / {r.project.name}</div>
      <div className="pagehead">
        <div>
          <div className="kicker">{r.project.name} · {cu ? `ClickUp · ${r.project.boardName}` : r.project.projectKey || r.project.boardName} · Sprint report</div>
          <h1>{r.headline}</h1>
          <p className="lede">{r.lede}</p>
        </div>
      </div>
      <div className="toolbar">
        <label className="sel">
          <span className="sr">Sprint</span>
          <select value={s.id} onChange={(e) => (location.hash = `#/p/${id}/${e.target.value}`)}>
            {r.sprints.map((x) => <option key={x.id} value={x.id}>{x.name}{x.state === 'active' ? ' (active)' : ''} · {fmtDate(x.start)}–{fmtDate(x.end)}</option>)}
          </select>
        </label>
        <span className="pill">{fmtDate(s.start)} – {fmtDate(s.end, true)}</span>
        {s.goal && <span className="pill">Goal: {s.goal}</span>}
        <span className="pill">Updated {fmtTime(r.generatedAt)}</span>
        <button className="btn" onClick={() => load(true)} disabled={busy}>{busy ? 'Refreshing…' : `Refresh from ${cu ? 'ClickUp' : 'Jira'}`}</button>
        <a className="btn" href={r.project.boardUrl} target="_blank" rel="noreferrer">Open in {cu ? 'ClickUp' : 'Jira'}</a>
        {r.email && <button className="btn primary" onClick={() => setShowEmail((v) => !v)} aria-expanded={showEmail}>{showEmail ? 'Hide' : 'Draft'} sprint summary email</button>}
      </div>
      {err && <p className="error">{err}</p>}
      {showEmail && r.email && <EmailDraft email={r.email} />}

      <section className="kpis" aria-label="Key figures">
        {k.pointsTotal > 0 && <Kpi big={<>{k.pointsDone}<small> / {k.pointsTotal}</small></>} label="Story points done" note={prev ? `Previous sprint: ${prev.completed}` : ''} />}
        <Kpi big={<>{k.issuesDone}<small> / {k.issuesTotal}</small></>} label={`Issues done (${k.issuesTotal ? Math.round((k.issuesDone / k.issuesTotal) * 100) : 0}%)`} note={prev ? `Previous: ${prev.issuesDone} of ${prev.issuesDone + prev.notDone}` : ''} />
        <Kpi big={k.carryOver} label={s.state === 'active' ? 'Still open' : 'Carried over'} note={k.inReview ? `${k.inReview} in review or testing` : ''} bad={k.carryOver > 0} />
        {k.pointsTotal > 0 && <Kpi big={k.avg3} label="Avg velocity, last 3 sprints" note={`10-sprint avg ${k.avgAll}`} />}
        <Kpi big={k.openBugs} label="Open bugs in sprint" note={`${k.bugsClosed} closed`} bad={k.openBugs > 0} />
        {r.project && k.pointsTotal >= 0 && <Kpi big={`${k.unestimatedPct}%`} label="Issues without estimates" note={`${k.unestimated} of ${k.issuesTotal}`} bad={k.unestimatedPct >= 20} />}
      </section>

      <SprintIssues r={r} />

      {!cu && <section className="card" id="releases">
        <h2>{r.releases.filter((x) => x.released).length} production releases in the last {r.history.length} sprints{r.medianCadence ? `, one every ${r.medianCadence} days` : ''}</h2>
        <p className="sum">Released Jira versions since {fmtDate(r.history[0]?.start, true)}, plus anything planned but not released yet.</p>
        {r.releases.length ? (
          <>
            <ReleaseTimeline releases={r.releases} start={r.history[0].start} end={r.history.at(-1).end} />
            <div className="legend"><span><i style={{ background: 'var(--done)' }} />Released</span><span><i className="ring" />Unreleased</span></div>
            <div className="scroll">
              <table className="stack">
                <thead><tr><th>Version</th><th>Release date</th><th>Status</th><th className="n">Days since previous</th></tr></thead>
                <tbody>
                  {r.releases.slice().reverse().map((v, i, a) => {
                    const p = a.slice(i + 1).find((x) => x.released && x.date);
                    const gap = v.released && v.date && p ? Math.round((Date.parse(v.date) - Date.parse(p.date)) / 864e5) + ' days' : '—';
                    return <tr key={v.name}><td>{v.name}</td><td className="nowrap">{v.date ? fmtDate(v.date, true) : '—'}</td><td><span className={`tag ${v.released ? 'done' : 'fly'}`}>{v.released ? 'Released' : 'Unreleased'}</span></td><td className="n">{gap}</td></tr>;
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : <p className="muted">No Jira versions with release dates in this period. If the team doesn't use Jira releases, this section stays empty.</p>}
      </section>}

      <section className="card" id="velocity">
        <h2>Velocity: committed vs completed, last {r.history.length} sprints</h2>
        <p className="sum">{velocitySummary(r)}</p>
        <div className="legend"><span><i style={{ background: 'var(--grey)' }} />Committed at sprint start</span><span><i style={{ background: 'var(--done)' }} />Completed</span></div>
        <GroupedBars
          series={[{ key: 'committed', label: 'Committed', color: 'var(--grey)' }, { key: 'completed', label: 'Completed', color: 'var(--done)' }]}
          rows={r.history.map((h) => ({ label: shortSprint(h.name), short: shortSprint(h.name).replace('Sprint ', ''), tipTitle: `${h.name} · ${fmtDate(h.start)}–${fmtDate(h.end)}`, values: { committed: h.committed, completed: h.completed }, extra: [`${h.issuesDone} issues done · ${h.notDone} not done`, `${h.added} added mid-sprint`] }))}
        />
        <h3>Say/do ratio and scope change</h3>
        <p className="sum">{sayDoSummary(r)}</p>
        <div className="legend"><span><i style={{ background: 'var(--fly)' }} />Issues added after sprint start</span><span><i style={{ background: 'var(--grey)' }} />Issues removed</span></div>
        <GroupedBars height={220} valueLabels="none"
          series={[{ key: 'added', label: 'Added mid-sprint', color: 'var(--fly)' }, { key: 'removed', label: 'Removed', color: 'var(--grey)' }]}
          rows={r.history.map((h) => ({ label: shortSprint(h.name), short: shortSprint(h.name).replace('Sprint ', ''), tipTitle: h.name, values: { added: h.added, removed: h.removed }, extra: [h.sayDo === null ? 'Say/do: no commitment at start' : `Say/do: ${h.sayDo}%`] }))} />
        <div className="scroll">
          <table className="stack">
            <thead><tr><th>Sprint</th><th>Dates</th><th className="n">Committed</th><th className="n">Completed</th><th className="n">Say/do</th><th className="n">Issues done</th><th className="n">Not done</th><th className="n">Added mid-sprint</th><th className="n">Removed</th></tr></thead>
            <tbody>
              {r.history.slice().reverse().map((h) => (
                <tr key={h.id}><td className="key">{h.name}{h.state === 'active' && <> <span className="tag fly">active</span></>}</td><td className="nowrap">{fmtDate(h.start)} – {fmtDate(h.end)}</td><td className="n">{h.committed}</td><td className="n">{h.completed}</td><td className="n">{h.sayDo === null ? '—' : <span className={h.sayDo < 70 || h.sayDo > 130 ? 'dn' : ''}>{h.sayDo}%</span>}</td><td className="n">{h.issuesDone}</td><td className="n">{h.notDone}</td><td className="n">{h.added}</td><td className="n">{h.removed}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card" id="features">
        <h2>Feature-wise estimated vs actual</h2>
        <p className="sum">{featureSummary(r, unit)}</p>
        <div className="legend"><span><i style={{ background: 'var(--grey)' }} />Estimated {unit}</span><span><i style={{ background: 'var(--done)' }} />{r.featureMode === 'hours' ? 'Logged hours' : r.featureMode === 'points' ? 'Points delivered' : 'Issues done'}</span>{r.featureMode === 'hours' && <span><i style={{ background: 'var(--rust)' }} />Over estimate</span>}</div>
        {r.features.length ? <FeatureBars features={r.features} unit={unit} /> : <p className="muted">No issues in these sprints.</p>}
      </section>

      <section className="card" id="aging">
        <h2>Carry-over aging: {r.carryAging.length ? `${r.carryAging.length} open issue${r.carryAging.length > 1 ? 's have' : ' has'} slipped from earlier sprints` : 'nothing has slipped from earlier sprints'}</h2>
        <p className="sum">{r.carryAging.length ? `${(() => { const n = r.carryAging.filter((c) => c.sprints >= 3).length; return n === 1 ? '1 of them has' : `${n} of them have`; })()} been in 3 or more sprints. Issues that keep rolling over are usually too big, blocked, or not really a priority: split, unblock or drop them.` : 'Every open issue in this sprint is in its first sprint.'}</p>
        {r.carryAging.length > 0 && (
          <table className="stack">
            <thead><tr><th>Key</th><th>Summary</th><th>Status</th><th>Sprints so far</th><th className="n">Points</th></tr></thead>
            <tbody>
              {r.carryAging.map((c) => (
                <tr key={c.key}>
                  <td className="key"><a href={c.url} target="_blank" rel="noreferrer">{c.key}</a></td>
                  <td>{c.summary}</td>
                  <td><span className={`tag ${/review|qa|test/i.test(c.status) ? 'rev' : catClass[c.cat]}`}>{c.status}</span></td>
                  <td className="nowrap"><span className="dots" aria-label={`${c.sprints} sprints`}>{Array.from({ length: Math.min(c.sprints, 8) }, (_, i) => <i key={i} className={c.sprints >= 3 ? 'hot' : ''} />)}</span> {c.sprints}</td>
                  <td className="n">{c.points ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card" id="flow">
        <h2>Flow: {r.flow.cycle.count ? `issues take ${r.flow.cycle.median} days from start to done (median)` : 'cycle time and time in status'}</h2>
        <p className="sum">From the {cu ? 'ClickUp Time in Status data' : 'Jira status history'} of the {r.flow.covered} items in {r.sprint.name}. Cycle time runs from the first move into an in-progress status to resolution.{r.flow.cycle.count ? ` 85% of finished issues took ${r.flow.cycle.p85} days or less.` : ' No issue in this sprint has gone from in progress to done yet.'}</p>
        <div className="grid2">
          <div>
            <h3>Average days in each status</h3>
            <div className="rows">
              {r.flow.timeInStatus.map((t) => {
                const max = Math.max(...r.flow.timeInStatus.map((x) => x.avgDays), 1);
                return <div className="row" key={t.name}><span>{t.name}</span><div className="bar"><i style={{ width: (t.avgDays / max) * 100 + '%', background: /review|qa|test/i.test(t.name) ? 'var(--rust)' : t.cat === 'new' ? 'var(--grey)' : 'var(--fly)' }} /></div><span className="n">{t.avgDays}d</span></div>;
              })}
              {!r.flow.timeInStatus.length && <p className="muted">No status history available.{cu ? ' Turn on the Time in Status ClickApp for this Space to see it.' : ''}</p>}
            </div>
          </div>
          <div>
            <h3>Oldest open items (days in current status)</h3>
            <table>
              <tbody>
                {r.flow.oldestOpen.map((o) => (
                  <tr key={o.key}><td className="key"><a href={o.url} target="_blank" rel="noreferrer">{o.key}</a></td><td>{o.status}</td><td className="n">{o.days} days</td></tr>
                ))}
              </tbody>
            </table>
            {!r.flow.oldestOpen.length && <p className="muted">Nothing open.</p>}
          </div>
        </div>
      </section>

      <section className="card" id="bugs">
        <h2>Bugs: {r.bugTotals.created} raised, {r.bugTotals.resolved} resolved in the last 5 months</h2>
        <p className="sum">All bugs in the Jira project by month, not only the ones in sprints.</p>
        <div className="legend"><span><i style={{ background: 'var(--rust)' }} />Created</span><span><i style={{ background: 'var(--done)' }} />Resolved</span></div>
        <GroupedBars height={240} series={[{ key: 'created', label: 'Created', color: 'var(--rust)' }, { key: 'resolved', label: 'Resolved', color: 'var(--done)' }]}
          rows={r.bugsByMonth.map((m) => ({ label: m.label, values: { created: m.created, resolved: m.resolved } }))} valueLabels="none" />
      </section>

      {r.fixes.length > 0 && (
        <section className="card" id="actions">
          <h2>What to fix before the next sprint</h2>
          <div className="fix">{r.fixes.map((f) => <div key={f.title}><b>{f.title}</b><p>{f.body}</p></div>)}</div>
        </section>
      )}

      <section className="card">
        <h2>How the numbers are counted</h2>
        <dl className="defs">
          <dt>Committed</dt><dd>{cu ? 'Sprint points of tasks that existed when the sprint started. ClickUp keeps no sprint snapshot, so tasks moved in later from the backlog count as committed, and removed tasks are not tracked.' : 'Story points in the sprint when it was started (Jira velocity report). Issues added later aren\u2019t counted.'}</dd>
          <dt>Completed</dt><dd>Story points of issues in a Done status when the sprint closed. For an active sprint, as of the last refresh.</dd>
          <dt>Still open / carried over</dt><dd>Sprint issues not in a Done status category.</dd>
          <dt>Feature-wise</dt><dd>{cu ? 'Tasks grouped by an Epic/Feature/Module custom field, or else their parent task' : 'Issues grouped by their epic'} across the last {r.history.length} sprints. {r.featureMode === 'hours' ? `Estimated = time estimate, actual = time tracked in ${cu ? 'ClickUp' : 'Jira'}.` : r.featureMode === 'points' ? 'No time is tracked, so estimated = points planned and actual = points of finished work.' : 'No estimation field is used, so both bars count items.'}</dd>
          <dt>Say/do</dt><dd>Completed points ÷ committed points for a closed sprint. Blank when nothing was committed at sprint start.</dd>
          <dt>Carry-over aging</dt><dd>{cu ? 'How many of the last sprint lists an open task appears in (ClickUp tasks in multiple lists).' : 'How many sprints an open issue has been in, counting the current one (Jira\u2019s closed sprints on the issue + 1).'}</dd>
          <dt>Cycle time</dt><dd>Days from an issue's first move into an in-progress status to its resolution. Time in status averages calendar days per status across this sprint's issues.</dd>
          {!cu && <><dt>Releases</dt><dd>Jira project versions with a release date in the window, plus unreleased versions.</dd></>}
        </dl>
      </section>
    </article>
  );
}

function Kpi({ big, label, note, bad }) {
  return <div className="kpi"><b>{big}</b><span>{label}</span>{note && <em className={bad ? 'dn' : ''}>{note}</em>}</div>;
}

function velocitySummary(r) {
  const closed = r.history.filter((h) => h.state === 'closed');
  if (!closed.length) return 'No closed sprints yet.';
  const vals = closed.map((h) => h.completed);
  const zero = r.history.filter((h) => h.committed === 0 && h.hasReport).length;
  return `Completed points ranged from ${Math.min(...vals)} to ${Math.max(...vals)}, averaging ${r.kpis.avgAll}.${zero ? ` ${zero} sprint${zero > 1 ? 's' : ''} started with nothing committed, so committed vs completed isn't comparable for ${zero > 1 ? 'those' : 'that one'}.` : ''}`;
}

function sayDoSummary(r) {
  const added = r.history.reduce((t, h) => t + h.added, 0);
  const avgAdded = r.history.length ? Math.round(added / r.history.length) : 0;
  const sd = r.sayDoAvg === null ? 'No closed sprint had committed points, so say/do can\u2019t be calculated.' : `Average say/do across closed sprints is ${r.sayDoAvg}% (completed ÷ committed points; 80–110% is healthy).`;
  return `${sd} On average ${avgAdded} issues were added to each sprint after it started.`;
}

function EmailDraft({ email, title = 'Sprint summary email' }) {
  const [body, setBody] = useState(email.body);
  const [copied, setCopied] = useState('');
  useEffect(() => setBody(email.body), [email]);
  const copy = async (text, what) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(''), 1500); } catch { setCopied('Copy failed: select the text and copy it'); }
  };
  const gmail = `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(body)}`;
  return (
    <section className="card email">
      <h2>{title}</h2>
      <p className="sum">Drafted from this report in your usual format. Edit anything below, then copy it or open it in Gmail.</p>
      <label>Subject<input readOnly value={email.subject} onFocus={(e) => e.target.select()} /></label>
      <label>Body<textarea value={body} onChange={(e) => setBody(e.target.value)} rows={Math.min(28, body.split('\n').length + 2)} /></label>
      <div className="row-actions">
        <button className="btn" onClick={() => copy(email.subject, 'Subject copied')}>Copy subject</button>
        <button className="btn" onClick={() => copy(body, 'Body copied')}>Copy body</button>
        <a className="btn primary" href={gmail} target="_blank" rel="noreferrer">Open in Gmail</a>
        {copied && <span className="muted small" role="status">{copied}</span>}
      </div>
    </section>
  );
}

function featureSummary(r, unit) {
  const f = r.features.filter((x) => x.name !== 'No epic');
  if (!f.length) return `No work in these sprints is linked to an epic. Link issues to epics in Jira to see feature-level ${unit}.`;
  const top = f[0];
  const noEpic = r.features.find((x) => x.name === 'No epic');
  return `${top.name} is the largest feature: ${top.estimated} ${unit} estimated, ${top.actual} ${r.featureMode === 'hours' ? 'logged' : 'delivered'}.${noEpic ? ` ${noEpic.issues} issues aren't linked to any epic.` : ''}`;
}

function SprintIssues({ r }) {
  const [f, setF] = useState('all');
  const k = r.kpis;
  const bugs = r.issues.filter((i) => /bug|defect/i.test(i.type)).length;
  const list = useMemo(() => r.issues.filter((i) =>
    f === 'all' || (f === 'open' && i.cat !== 'done') || (f === 'done' && i.cat === 'done') || (f === 'bug' && /bug|defect/i.test(i.type)) || (f === 'sub' && i.parentKey)), [r, f]);
  const subs = r.issues.filter((i) => i.parentKey).length;
  const filters = [['all', `All ${k.issuesTotal}`], ['open', `${r.sprint.state === 'active' ? 'Open' : 'Carried over'} ${k.carryOver}`], ['bug', `Bugs ${bugs}`], ['done', `Done ${k.issuesDone}`], ...(subs ? [['sub', `Subtasks ${subs}`]] : [])];
  const color = (c) => (c === 'done' ? 'var(--done)' : c === 'indeterminate' ? 'var(--fly)' : 'var(--grey)');
  return (
    <section className="card" id="sprint">
      <h2>Where the {k.issuesTotal} issues stand</h2>
      <div className="grid2">
        <div className="rows">
          {r.statuses.map((x) => (
            <div className="row" key={x.name}><span>{x.name}</span><div className="bar"><i style={{ width: (x.count / k.issuesTotal) * 100 + '%', background: /review|qa|test/i.test(x.name) ? 'var(--rust)' : color(x.cat) }} /></div><span className="n">{x.count}</span></div>
          ))}
        </div>
        <div className="rows">
          {r.types.map((x) => (
            <div className="row" key={x.name}><span>{x.name}</span><div className="bar"><i style={{ width: (x.count / k.issuesTotal) * 100 + '%', background: /bug|defect/i.test(x.name) ? 'var(--rust)' : 'var(--done)' }} /></div><span className="n">{x.count}</span></div>
          ))}
        </div>
      </div>
      <h3>{r.sprint.name} issues</h3>
      <div className="filters" role="group" aria-label="Filter issues">
        {filters.map(([key, label]) => <button key={key} aria-pressed={f === key} onClick={() => setF(key)}>{label}</button>)}
      </div>
      <table className="stack">
        <thead><tr><th>Key</th><th>Summary</th><th>Type</th><th>Status</th><th>Assignee</th><th>Epic</th><th className="n">Points</th></tr></thead>
        <tbody>
          {list.map((i) => (
            <tr key={i.key}>
              <td className="key"><a href={i.url} target="_blank" rel="noreferrer">{i.key}</a></td>
              <td>{i.parentKey && <span className="sub muted small">↳ Subtask of {i.parentSummary || i.parentKey}</span>}{i.summary}</td><td>{i.type}</td>
              <td><span className={`tag ${/review|qa|test/i.test(i.status) && i.cat !== 'done' ? 'rev' : catClass[i.cat]}`}>{i.status}</span></td>
              <td>{i.assignee}</td><td>{i.epic || '—'}</td><td className="n">{i.points ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const GROUP_COLORS = { 'To do': 'var(--grey)', 'In progress': 'var(--fly)', 'Review / QA': 'var(--rust)', Done: 'var(--done)' };

function Kanban({ r, weeks, setWeeks, busy, err, onRefresh, showEmail, setShowEmail }) {
  const k = r.kpis;
  const cu = r.source === 'clickup';
  const tool = cu ? 'ClickUp' : 'Jira';
  const maxAge = Math.max(1, ...r.aging.map((a) => a.ageDays), r.cycle.p85 || 0);
  return (
    <article>
      <div className="crumbs"><a href="#/">Projects</a> / {r.project.name}</div>
      <div className="pagehead">
        <div>
          <div className="kicker">{r.project.name} · {tool} · Kanban flow report</div>
          <h1>{r.headline}</h1>
          <p className="lede">{r.lede}</p>
        </div>
      </div>
      <div className="toolbar">
        <label className="sel">
          <span className="sr">Period</span>
          <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
            {[1, 2, 4, 8, 12].map((w) => <option key={w} value={w}>Last {w === 1 ? 'week' : `${w} weeks`}</option>)}
          </select>
        </label>
        <span className="pill">{fmtDate(r.period.start)} – {fmtDate(r.period.end, true)}</span>
        <span className="pill">Updated {fmtTime(r.generatedAt)}</span>
        <button className="btn" onClick={onRefresh} disabled={busy}>{busy ? 'Refreshing…' : `Refresh from ${tool}`}</button>
        <a className="btn" href={r.project.boardUrl} target="_blank" rel="noreferrer">Open in {tool}</a>
        <button className="btn primary" onClick={() => setShowEmail((v) => !v)} aria-expanded={showEmail}>{showEmail ? 'Hide' : 'Draft'} update email</button>
      </div>
      {err && <p className="error">{err}</p>}
      {showEmail && <EmailDraft email={r.email} title="Project update email" />}

      <section className="kpis" aria-label="Key figures">
        <Kpi big={k.throughput} label="Items finished" note={`Previous period: ${k.throughputPrev}`} bad={k.throughput < k.throughputPrev} />
        <Kpi big={k.avgThroughput} label="Avg per week" note="Throughput" />
        <Kpi big={k.cycleMedian === null ? '—' : <>{k.cycleMedian}<small> d</small></>} label="Median cycle time" note={k.cycleP85 === null ? '' : `85% within ${k.cycleP85} days`} />
        <Kpi big={k.wip} label="Work in progress" note={k.inReview ? `${k.inReview} in review or QA` : ''} />
        <Kpi big={k.agingOver} label="Aging items" note="Older than 85% of finished work" bad={k.agingOver > 0} />
        <Kpi big={k.created} label="New items added" note={k.created > k.throughput ? 'More than finished' : 'Within throughput'} bad={k.created > k.throughput} />
      </section>

      <section className="card" id="status">
        <h2>Where the {k.open} open items stand</h2>
        <div className="grid2">
          <div className="rows">
            {r.wipByStatus.map((x) => (
              <div className="row" key={x.name}><span>{x.name}</span><div className="bar"><i style={{ width: (x.count / Math.max(1, k.open)) * 100 + '%', background: GROUP_COLORS[x.group] }} /></div><span className="n">{x.count}</span></div>
            ))}
          </div>
          <div>
            <div className="rows">
              {r.wipByPerson.length ? r.wipByPerson.map((x) => (
                <div className="row" key={x.name}><span>{x.name}</span><div className="bar"><i style={{ width: (x.count / Math.max(1, k.wip)) * 100 + '%', background: 'var(--fly)' }} /></div><span className="n">{x.count}</span></div>
              )) : <p className="muted">Nobody has work in progress.</p>}
            </div>
            <p className="muted small">In-progress items per person.</p>
          </div>
        </div>
        <KanbanIssues r={r} />
      </section>

      <section className="card" id="throughput">
        <h2>Throughput: {k.avgThroughput} items a week</h2>
        <p className="sum">Items finished per week over the last 12 weeks (the current week is still in progress). Throughput is the Kanban equivalent of velocity.</p>
        <GroupedBars height={240} series={[{ key: 'done', label: 'Finished', color: 'var(--done)' }]}
          rows={r.weekly.map((w, i) => ({ label: w.label, short: w.label.split(' ')[0], tipTitle: `Week of ${w.label}${i === r.weekly.length - 1 ? ' (in progress)' : ''}`, values: { done: w.done } }))} />
      </section>

      <section className="card" id="cfd">
        <h2>Cumulative flow</h2>
        <p className="sum">Items in each stage, day by day, for the selected period. Parallel bands mean steady flow; a widening band shows where work is piling up.</p>
        <div className="legend">{['Done', 'Review / QA', 'In progress', 'To do'].map((g) => <span key={g}><i style={{ background: GROUP_COLORS[g] }} />{g}</span>)}</div>
        <StackedArea days={r.cfd.days} series={r.cfd.series} colors={GROUP_COLORS} />
      </section>

      <section className="card" id="cycle">
        <h2>Cycle time: {r.cycle.median === null ? 'no items finished in this period' : `half of the work finishes within ${r.cycle.median} days`}</h2>
        <p className="sum">Each dot is an item finished in the period, placed by finish date and the days it took from first moving into progress.{r.cycle.p85 !== null ? ` Use the 85% line as a delivery promise: "most items are done within ${r.cycle.p85} days".` : ''}{r.cycle.leadFallback ? ` ${r.cycle.leadFallback} item${r.cycle.leadFallback > 1 ? 's have' : ' has'} no status history, so ${r.cycle.leadFallback > 1 ? 'they are' : 'it is'} measured from creation (orange).` : ''}</p>
        <CycleScatter items={r.cycle.items} median={r.cycle.median} p85={r.cycle.p85} start={r.period.start} end={r.period.end} />
      </section>

      <section className="card" id="aging">
        <h2>Work item age: {r.aging.filter((a) => a.over).length ? `${r.aging.filter((a) => a.over).length} item${r.aging.filter((a) => a.over).length > 1 ? 's are' : ' is'} older than usual` : 'nothing is stuck'}</h2>
        <p className="sum">Started items that aren't done yet, oldest first. Red means older than {r.cycle.p85 ?? '—'} days, the 85th percentile cycle time.</p>
        {r.aging.length ? (
          <table className="stack">
            <thead><tr><th>Key</th><th>Summary</th><th>Status</th><th>Assignee</th><th>Age</th></tr></thead>
            <tbody>
              {r.aging.map((a) => (
                <tr key={a.key}>
                  <td className="key"><a href={a.url} target="_blank" rel="noreferrer">{a.key}</a></td>
                  <td>{a.summary}</td>
                  <td><span className={`tag ${a.group === 'Review / QA' ? 'rev' : 'fly'}`}>{a.status}</span></td>
                  <td>{a.assignee}</td>
                  <td className="nowrap"><span className="agebar"><i style={{ width: (a.ageDays / maxAge) * 100 + '%', background: a.over ? 'var(--rust)' : 'var(--fly)' }} /></span> {a.ageDays}d</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted">Nothing is in progress.</p>}
      </section>

      <section className="card" id="intake">
        <h2>Created vs finished per week</h2>
        <p className="sum">If new work keeps arriving faster than it is finished, the backlog grows and lead times stretch.</p>
        <div className="legend"><span><i style={{ background: 'var(--fly)' }} />Created</span><span><i style={{ background: 'var(--done)' }} />Finished</span></div>
        <GroupedBars height={240} valueLabels="none" series={[{ key: 'created', label: 'Created', color: 'var(--fly)' }, { key: 'done', label: 'Finished', color: 'var(--done)' }]}
          rows={r.weekly.map((w) => ({ label: w.label, short: w.label.split(' ')[0], tipTitle: `Week of ${w.label}`, values: { created: w.created, done: w.done } }))} />
      </section>

      <section className="card" id="tis">
        <h2>Average days in each status</h2>
        <p className="sum">Across open items and items finished in the period. Long waits in review or QA are the usual bottleneck.</p>
        <div className="rows">
          {r.timeInStatus.map((t) => {
            const max = Math.max(...r.timeInStatus.map((x) => x.avgDays), 1);
            return <div className="row" key={t.name}><span>{t.name}</span><div className="bar"><i style={{ width: (t.avgDays / max) * 100 + '%', background: GROUP_COLORS[t.cat === 'new' ? 'To do' : /review|qa|test|verif|uat|approv/i.test(t.name) ? 'Review / QA' : 'In progress'] }} /></div><span className="n">{t.avgDays}d</span></div>;
          })}
          {!r.timeInStatus.length && <p className="muted">No status history available.{cu ? ' Turn on the Time in Status ClickApp for this Space to see it.' : ''}</p>}
        </div>
      </section>

      <section className="card" id="features">
        <h2>Feature-wise estimated vs actual</h2>
        <p className="sum">Open work plus work finished in the period, grouped by {cu ? 'Epic/Feature/Module field or parent task' : 'epic'}.</p>
        <div className="legend"><span><i style={{ background: 'var(--grey)' }} />Estimated {r.featureMode}</span><span><i style={{ background: 'var(--done)' }} />{r.featureMode === 'hours' ? 'Tracked hours' : r.featureMode === 'points' ? 'Points delivered' : 'Items done'}</span>{r.featureMode === 'hours' && <span><i style={{ background: 'var(--rust)' }} />Over estimate</span>}</div>
        {r.features.length ? <FeatureBars features={r.features} unit={r.featureMode} /> : <p className="muted">No items.</p>}
      </section>

      <section className="card" id="bugs">
        <h2>Bugs: {r.bugTotals.created} raised, {r.bugTotals.resolved} resolved in the last 5 months</h2>
        <div className="legend"><span><i style={{ background: 'var(--rust)' }} />Created</span><span><i style={{ background: 'var(--done)' }} />Resolved</span></div>
        <GroupedBars height={220} valueLabels="none" series={[{ key: 'created', label: 'Created', color: 'var(--rust)' }, { key: 'resolved', label: 'Resolved', color: 'var(--done)' }]}
          rows={r.bugsByMonth.map((m) => ({ label: m.label, values: { created: m.created, resolved: m.resolved } }))} />
      </section>

      {r.fixes.length > 0 && (
        <section className="card" id="actions">
          <h2>What to fix next</h2>
          <div className="fix">{r.fixes.map((f) => <div key={f.title}><b>{f.title}</b><p>{f.body}</p></div>)}</div>
        </section>
      )}

      <section className="card">
        <h2>How the numbers are counted</h2>
        <dl className="defs">
          <dt>Kanban mode</dt><dd>Used automatically because this {tool} {cu ? 'folder/list' : 'board'} has no sprints.</dd>
          <dt>Throughput</dt><dd>Items moved to a done/closed status, per week or in the selected period.</dd>
          <dt>Cycle time</dt><dd>Days from an item's first move into an in-progress status until it was done. Items with no status history are measured from creation.</dd>
          <dt>Work item age</dt><dd>Days since an open item first moved into progress.</dd>
          <dt>Cumulative flow</dt><dd>Status groups: To do (not started), In progress, Review / QA (statuses named review, QA, test, verify, UAT or approval), Done.</dd>
          <dt>Created vs finished</dt><dd>Items created each week versus items finished that week.</dd>
        </dl>
      </section>
    </article>
  );
}

function KanbanIssues({ r }) {
  const [f, setF] = useState('open');
  const subs = r.issues.filter((i) => i.parentKey).length;
  const bugs = r.issues.filter((i) => /bug|defect/i.test(i.type)).length;
  const list = useMemo(() => r.issues.filter((i) =>
    f === 'all' || (f === 'open' && i.cat !== 'done') || (f === 'wip' && i.cat === 'indeterminate') || (f === 'done' && i.cat === 'done') || (f === 'bug' && /bug|defect/i.test(i.type)) || (f === 'sub' && i.parentKey)), [r, f]);
  const filters = [['open', `Open ${r.kpis.open}`], ['wip', `In progress ${r.kpis.wip}`], ['done', `Finished ${r.kpis.throughput}`], ['bug', `Bugs ${bugs}`], ...(subs ? [['sub', `Subtasks ${subs}`]] : []), ['all', `All ${r.issues.length}`]];
  return (
    <>
      <h3>Items</h3>
      <div className="filters" role="group" aria-label="Filter items">
        {filters.map(([key, label]) => <button key={key} aria-pressed={f === key} onClick={() => setF(key)}>{label}</button>)}
      </div>
      <table className="stack">
        <thead><tr><th>Key</th><th>Summary</th><th>Type</th><th>Status</th><th>Assignee</th><th>Epic</th><th>Done</th></tr></thead>
        <tbody>
          {list.map((i) => (
            <tr key={i.key}>
              <td className="key"><a href={i.url} target="_blank" rel="noreferrer">{i.key}</a></td>
              <td>{i.parentKey && <span className="sub muted small">↳ Subtask of {i.parentSummary || i.parentKey}</span>}{i.summary}</td>
              <td>{i.type}</td>
              <td><span className={`tag ${/review|qa|test/i.test(i.status) && i.cat !== 'done' ? 'rev' : catClass[i.cat]}`}>{i.status}</span></td>
              <td>{i.assignee}</td><td>{i.epic || '—'}</td><td className="nowrap">{i.done ? fmtDate(i.done) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!list.length && <p className="muted">Nothing here.</p>}
    </>
  );
}
