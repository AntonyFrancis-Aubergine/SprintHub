import React, { useEffect, useState } from 'react';
import { api, onUser, signIn, signOut, DEMO } from './api.js';
import Home from './pages/Home.jsx';
import Project from './pages/Project.jsx';
import Settings from './pages/Settings.jsx';

function useRoute() {
  const read = () => (location.hash.replace(/^#\/?/, '') || '').split('/').filter(Boolean);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => { setRoute(read()); window.scrollTo(0, 0); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return route;
}

export default function App() {
  const [user, setUser] = useState(undefined);
  const [me, setMe] = useState(null);
  const [authErr, setAuthErr] = useState('');
  const route = useRoute();

  useEffect(() => {
    let off = () => {};
    onUser(setUser).then((f) => (off = f));
    return () => off();
  }, []);

  useEffect(() => {
    if (!user) { setMe(null); return; }
    api.whoami().then(setMe).catch((e) => setAuthErr(e.message));
  }, [user]);

  if (user === undefined) return <div className="center muted">Loading…</div>;

  if (!user || authErr) {
    return (
      <div className="center">
        <div className="signin">
          <div className="kicker">Aubergine · Sprint Hub</div>
          <h1>Sprint reports for every project</h1>
          <p className="muted">Sign in with your Aubergine Google account to see live sprint reports from Jira.</p>
          {authErr && <p className="error">{authErr}</p>}
          <button className="btn primary" onClick={() => { setAuthErr(''); (authErr ? signOut() : Promise.resolve()).then(signIn).catch((e) => setAuthErr(e.message)); }}>
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  const [page, id, sprintId] = route;
  return (
    <>
      <header className="topbar">
        <a href="#/" className="brand">Sprint Hub</a>
        <nav>
          <a href="#/" aria-current={!page ? 'page' : undefined}>Projects</a>
          {me?.isAdmin && <a href="#/settings" aria-current={page === 'settings' ? 'page' : undefined}>Settings</a>}
        </nav>
        <div className="who">
          {DEMO && <span className="tag fly">Demo data</span>}
          <span className="muted hide-sm">{user.email}</span>
          <button className="link" onClick={signOut}>Sign out</button>
        </div>
      </header>
      <main className="wrap">
        {page === 'p' && id ? <Project id={id} sprintId={sprintId} isAdmin={me?.isAdmin} />
          : page === 'settings' && me?.isAdmin ? <Settings />
          : <Home canAdd={me?.canAddProjects ?? me?.isAdmin} isAdmin={me?.isAdmin} />}
      </main>
    </>
  );
}
