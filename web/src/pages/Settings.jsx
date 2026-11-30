import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Settings() {
  const [conns, setConns] = useState(null);
  const [projects, setProjects] = useState([]);
  const [err, setErr] = useState('');
  const load = () => {
    api.listConnections().then((r) => setConns(r.connections)).catch((e) => setErr(e.message));
    api.listProjects().then((r) => setProjects(r.projects)).catch(() => {});
  };
  useEffect(load, []);

  return (
    <>
      <div className="pagehead"><div><div className="kicker">Admin</div><h1>Settings</h1></div></div>

      <section className="card">
        <h2>Connections</h2>
        <p className="sum">Sprint Hub reads Jira with one Atlassian account per site, and ClickUp with one personal API token (it covers every workspace that token can see). Tokens are stored on the server and never sent back to the browser.</p>
        {err && <p className="error">{err}</p>}
        {conns && conns.length > 0 && (
          <table className="stack">
            <thead><tr><th>Source</th><th>Account</th><th>Added by</th><th></th></tr></thead>
            <tbody>
              {conns.map((c) => (
                <tr key={c.id || c.site}><td className="key">{c.site}</td><td>{c.accountName || c.email}<div className="muted small">{c.email}</div></td><td>{c.addedBy || '—'}</td>
                  <td><button className="link danger" onClick={() => api.removeConnection(c.id || c.site).then(load)}>Remove</button></td></tr>
              ))}
            </tbody>
          </table>
        )}
        {conns && conns.length === 0 && <p className="muted">No connections yet. Add one below before adding projects.</p>}
        <ConnectionForm onSaved={load} />
        <ClickUpForm onSaved={load} />
      </section>

      <section className="card">
        <h2>Projects</h2>
        <p className="sum">Rename or remove projects. Removing a project only removes it from Sprint Hub, not from Jira or ClickUp.</p>
        <table className="stack">
          <thead><tr><th>Name</th><th>Board / folder</th><th></th></tr></thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.id}>
                <td className="key">{p.name}</td>
                <td><a href={p.boardUrl} target="_blank" rel="noreferrer">{p.boardName}</a><div className="muted small">{p.site}</div></td>
                <td className="nowrap">
                  <button className="link" onClick={() => { const n = window.prompt?.('New name', p.name); if (n) api.renameProject(p.id, n).then(load).catch((e) => setErr(e.message)); }}>Rename</button>{' · '}
                  <RemoveButton onConfirm={() => api.removeProject(p.id).then(load).catch((e) => setErr(e.message))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function RemoveButton({ onConfirm }) {
  const [ask, setAsk] = useState(false);
  return ask
    ? <><button className="link danger" onClick={onConfirm}>Confirm remove</button>{' · '}<button className="link" onClick={() => setAsk(false)}>Cancel</button></>
    : <button className="link danger" onClick={() => setAsk(true)}>Remove</button>;
}

function ConnectionForm({ onSaved }) {
  const [site, setSite] = useState('');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const r = await api.saveConnection(site, email, token);
      setMsg({ ok: true, text: `Connected to ${r.site} as ${r.accountName || r.email}.` });
      setToken(''); onSaved();
    } catch (x) { setMsg({ ok: false, text: x.message }); }
    setBusy(false);
  };
  return (
    <form className="addform" onSubmit={submit}>
      <h3>Add a Jira connection</h3>
      <div className="formgrid">
        <label>Jira site<input required value={site} onChange={(e) => setSite(e.target.value)} placeholder="yourteam.atlassian.net" /></label>
        <label>Atlassian account email<input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@aubergine.co" /></label>
        <label>API token<input required type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} /></label>
      </div>
      <p className="muted small">Create a token at <a href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank" rel="noreferrer">id.atlassian.com → Security → API tokens</a>. Sprint Hub only reads from Jira.</p>
      {msg && <p className={msg.ok ? 'ok' : 'error'}>{msg.text}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Testing connection…' : 'Save connection'}</button>
    </form>
  );
}

function ClickUpForm({ onSaved }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const r = await api.saveClickUpConnection(token);
      setMsg({ ok: true, text: `Connected to ClickUp as ${r.accountName}: ${r.workspaces.join(', ')}.` });
      setToken(''); onSaved();
    } catch (x) { setMsg({ ok: false, text: x.message }); }
    setBusy(false);
  };
  return (
    <form className="addform" onSubmit={submit}>
      <h3>Add a ClickUp connection</h3>
      <label>ClickUp personal API token<input required type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="pk_…" /></label>
      <p className="muted small">In ClickUp: avatar (bottom left) → Settings → Apps → API Token → Generate, then copy it. Sprint Hub only reads from ClickUp.</p>
      {msg && <p className={msg.ok ? 'ok' : 'error'}>{msg.text}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Testing token…' : 'Save ClickUp connection'}</button>
    </form>
  );
}
