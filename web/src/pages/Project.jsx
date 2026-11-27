import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { GroupedBars, FeatureBars, ReleaseTimeline } from '../components/Charts.jsx';
import { fmtDate, fmtTime, shortSprint, catClass } from '../components/util.js';

export default function Project({ id, sprintId, isAdmin }) {
  const [r, setR] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const load = (refresh = false) => {
    setBusy(true); setErr('');
    return api.getReport(id, sprintId ? Number(sprintId) : null, refresh)
      .then(setR).catch((e) => setErr(e.message)).finally(() => setBusy(false));
  };
  useEffect(() => { setR(null); load(); }, [id, sprintId]);

  if (err && !r) return <div className="card"><p className="error">{err}</p><a href="#/">Back to projects</a></div>;
  if (!r) return <div className="card skeleton tall" aria-busy="true" />;
  if (r.empty) return <div className="card"><h1>{r.project.name}</h1><p className="muted">This board has no started sprints yet.</p></div>;

  const k = r.kpis, s = r.sprint, prev = r.prev;
  const unit = r.featureMode === 'hours' ? 'hours' : r.featureMode === 'points' ? 'points' : 'issues';

  return (
    <article>
      <div className="crumbs"><a href="#/">Projects</a> / {r.project.name}</div>
      <div className="pagehead">
        <div>
          <div className="kicker">{r.project.name} · {r.project.projectKey || r.project.boardName} · Sprint report</div>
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
        <button className="btn" onClick={() => load(true)} disabled={busy}>{busy ? 'Refreshing…' : 'Refresh from Jira'}</button>
        <a className="btn" href={r.project.boardUrl} target="_blank" rel="noreferrer">Open in Jira</a>
      </div>
      {err && <p className="error">{err}</p>}

      <section className="kpis" aria-label="Key figures">
        {k.pointsTotal > 0 && <Kpi big={<>{k.pointsDone}<small> / {k.pointsTotal}</small></>} label="Story points done" note={prev ? `Previous sprint: ${prev.completed}` : ''} />}
        <Kpi big={<>{k.issuesDone}<small> / {k.issuesTotal}</small></>} label={`Issues done (${k.issuesTotal ? Math.round((k.issuesDone / k.issuesTotal) * 100) : 0}%)`} note={prev ? `Previous: ${prev.issuesDone} of ${prev.issuesDone + prev.notDone}` : ''} />
        <Kpi big={k.carryOver} label={s.state === 'active' ? 'Still open' : 'Carried over'} note={k.inReview ? `${k.inReview} in review or testing` : ''} bad={k.carryOver > 0} />
        {k.pointsTotal > 0 && <Kpi big={k.avg3} label="Avg velocity, last 3 sprints" note={`10-sprint avg ${k.avgAll}`} />}
        <Kpi big={k.openBugs} label="Open bugs in sprint" note={`${k.bugsClosed} closed`} bad={k.openBugs > 0} />
        {r.project && k.pointsTotal >= 0 && <Kpi big={`${k.unestimatedPct}%`} label="Issues without estimates" note={`${k.unestimated} of ${k.issuesTotal}`} bad={k.unestimatedPct >= 20} />}
      </section>

      <SprintIssues r={r} />

      <section className="card" id="releases">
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
      </section>

      <section className="card" id="velocity">
        <h2>Velocity: committed vs completed, last {r.history.length} sprints</h2>
        <p className="sum">{velocitySummary(r)}</p>
        <div className="legend"><span><i style={{ background: 'var(--grey)' }} />Committed at sprint start</span><span><i style={{ background: 'var(--done)' }} />Completed</span></div>
        <GroupedBars
          series={[{ key: 'committed', label: 'Committed', color: 'var(--grey)' }, { key: 'completed', label: 'Completed', color: 'var(--done)' }]}
          rows={r.history.map((h) => ({ label: shortSprint(h.name), short: shortSprint(h.name).replace('Sprint ', ''), tipTitle: `${h.name} · ${fmtDate(h.start)}–${fmtDate(h.end)}`, values: { committed: h.committed, completed: h.completed }, extra: [`${h.issuesDone} issues done · ${h.notDone} not done`, `${h.added} added mid-sprint`] }))}
        />
        <div className="scroll">
          <table className="stack">
            <thead><tr><th>Sprint</th><th>Dates</th><th className="n">Committed</th><th className="n">Completed</th><th className="n">Issues done</th><th className="n">Not done</th><th className="n">Added mid-sprint</th><th className="n">Removed</th></tr></thead>
            <tbody>
              {r.history.slice().reverse().map((h) => (
                <tr key={h.id}><td className="key">{h.name}{h.state === 'active' && <> <span className="tag fly">active</span></>}</td><td className="nowrap">{fmtDate(h.start)} – {fmtDate(h.end)}</td><td className="n">{h.committed}</td><td className="n">{h.completed}</td><td className="n">{h.issuesDone}</td><td className="n">{h.notDone}</td><td className="n">{h.added}</td><td className="n">{h.removed}</td></tr>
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
          <dt>Committed</dt><dd>Story points in the sprint when it was started (Jira velocity report). Issues added later aren't counted.</dd>
          <dt>Completed</dt><dd>Story points of issues in a Done status when the sprint closed. For an active sprint, as of the last refresh.</dd>
          <dt>Still open / carried over</dt><dd>Sprint issues not in a Done status category.</dd>
          <dt>Feature-wise</dt><dd>Issues grouped by their epic across the last {r.history.length} sprints. {r.featureMode === 'hours' ? 'Estimated = original estimate, actual = time logged in Jira.' : r.featureMode === 'points' ? 'Jira has no time logged for this project, so estimated = story points planned and actual = story points of issues done.' : 'This board has no estimation field, so both bars count issues.'}</dd>
          <dt>Releases</dt><dd>Jira project versions with a release date in the window, plus unreleased versions.</dd>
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
    f === 'all' || (f === 'open' && i.cat !== 'done') || (f === 'done' && i.cat === 'done') || (f === 'bug' && /bug|defect/i.test(i.type))), [r, f]);
  const filters = [['all', `All ${k.issuesTotal}`], ['open', `${r.sprint.state === 'active' ? 'Open' : 'Carried over'} ${k.carryOver}`], ['bug', `Bugs ${bugs}`], ['done', `Done ${k.issuesDone}`]];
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
              <td className="key"><a href={`https://${r.project.site}/browse/${i.key}`} target="_blank" rel="noreferrer">{i.key}</a></td>
              <td>{i.summary}</td><td>{i.type}</td>
              <td><span className={`tag ${/review|qa|test/i.test(i.status) && i.cat !== 'done' ? 'rev' : catClass[i.cat]}`}>{i.status}</span></td>
              <td>{i.assignee}</td><td>{i.epic || '—'}</td><td className="n">{i.points ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
