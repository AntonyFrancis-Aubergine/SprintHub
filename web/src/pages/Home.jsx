import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { fmtDate } from '../components/util.js';

export default function Home({ canAdd, isAdmin }) {
  const [projects, setProjects] = useState(null);
  const [err, setErr] = useState('');
  const [adding, setAdding] = useState(false);

  const load = () => api.listProjects().then((r) => setProjects(r.projects)).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  return (
    <>
      <div className="pagehead">
        <div>
          <div className="kicker">Aubergine Solutions</div>
          <h1>Projects</h1>
          <p className="muted">Live sprint reports pulled from each project's Jira board.</p>
        </div>
        {canAdd && !adding && <button className="btn primary" onClick={() => setAdding(true)}>Add project</button>}
      </div>

      {adding && <AddProject isAdmin={isAdmin} onDone={(p) => { setAdding(false); if (p) location.hash = `#/p/${p.id}`; }} />}
      {err && <p className="error">{err}</p>}
      {!projects && !err && <div className="grid">{[0, 1, 2].map((i) => <div key={i} className="pcard skeleton" />)}</div>}
      {projects && projects.length === 0 && (
        <div className="card empty">
          <h2>No projects yet</h2>
          <p className="muted">{canAdd ? 'Paste a Jira board link to add your first project.' : 'Ask an admin to add your project.'}</p>
        </div>
      )}
      {projects && projects.length > 0 && (
        <div className="grid">
          {projects.map((p) => <ProjectCard key={p.id} p={p} />)}
        </div>
      )}
    </>
  );
}

function ProjectCard({ p }) {
  const s = p.summary;
  const k = s?.kpis;
  const pct = k && k.issuesTotal ? Math.round((k.issuesDone / k.issuesTotal) * 100) : 0; // sprint mode only
  return (
    <a className="pcard" href={`#/p/${p.id}`}>
      <div className="pcard-top">
        <h2>{p.name}</h2>
        <span className="muted small">{p.source === 'clickup' ? `ClickUp · ${p.boardName}` : `Jira · ${p.projectKey || p.boardName} · ${p.site.replace('.atlassian.net', '')}`}</span>
      </div>
      {p.error && <p className="error small">{p.error}</p>}
      {s && p.mode === 'kanban' && (
        <>
          <div className="small"><b>Kanban</b> <span className="tag fly">last {s.period?.weeks || 4} weeks</span></div>
          <dl className="mini">
            <div><dt>Finished</dt><dd>{k.throughput}</dd></div>
            <div><dt>In progress</dt><dd>{k.wip}</dd></div>
            <div><dt>Cycle (median)</dt><dd>{k.cycleMedian ?? '—'}{k.cycleMedian !== null ? 'd' : ''}</dd></div>
            <div><dt>Aging</dt><dd>{k.agingOver}</dd></div>
          </dl>
        </>
      )}
      {s && p.mode !== 'kanban' && (
        <>
          <div className="small">
            <b>{s.sprint.name}</b> <span className={`tag ${s.sprint.state === 'active' ? 'fly' : 'todo'}`}>{s.sprint.state}</span>
            <div className="muted">{fmtDate(s.sprint.start)} – {fmtDate(s.sprint.end)}</div>
          </div>
          <div className="bar" aria-label={`${pct}% of issues done`}><i style={{ width: pct + '%', background: 'var(--done)' }} /></div>
          <dl className="mini">
            <div><dt>Issues done</dt><dd>{k.issuesDone}/{k.issuesTotal}</dd></div>
            {k.pointsTotal > 0 && <div><dt>Points done</dt><dd>{k.pointsDone}/{k.pointsTotal}</dd></div>}
            <div><dt>Open</dt><dd>{k.carryOver}</dd></div>
            <div><dt>Open bugs</dt><dd>{k.openBugs}</dd></div>
          </dl>
        </>
      )}
      {!s && !p.error && <p className="muted small">No data on this board yet.</p>}
    </a>
  );
}

function AddProject({ onDone, isAdmin }) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { onDone(await api.addProject(url, name)); } catch (x) { setErr(x.message); setBusy(false); }
  };
  return (
    <form className="card addform" onSubmit={submit}>
      <h2>Add a project</h2>
      <p className="muted">Paste a <b>Jira</b> board link (scrum or Kanban) like https://yourteam.atlassian.net/jira/software/projects/CR/boards/2, or a <b>ClickUp</b> folder or list link (https://app.clickup.com/1234567/v/f/9011111/9010000). A link to any sprint list inside the folder works too.</p>
      <label>Jira board or ClickUp folder link<input required type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…atlassian.net/… or https://app.clickup.com/…" /></label>
      <label>Display name <span className="muted">(optional, defaults to the Jira project or ClickUp folder name)</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cubii" /></label>
      {err && <p className="error">{err} {/connection/i.test(err) && isAdmin && <a href="#/settings">Open Settings</a>}</p>}
      <div className="row-actions">
        <button className="btn primary" disabled={busy}>{busy ? 'Checking…' : 'Add project'}</button>
        <button type="button" className="btn" onClick={() => onDone(null)}>Cancel</button>
      </div>
    </form>
  );
}
