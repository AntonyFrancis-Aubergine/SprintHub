// One API surface for the app. Real mode calls the Cloudflare Pages Function at /api/* with a Firebase ID token;
// demo mode (npm run demo) serves a snapshot of the Nexus CR board so the UI can be previewed without Firebase.
import demoReport from './demo/report.json';

export const DEMO = import.meta.env.VITE_DEMO === '1';
const ALLOWED = import.meta.env.VITE_ALLOWED_DOMAIN || 'aubergine.co';

let fb = null;
async function firebase() {
  if (fb) return fb;
  const [{ initializeApp }, auth] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
  const config = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  };
  if (!config.apiKey) throw new Error('Firebase config missing: fill web/.env.local before building (see README).');
  const app = initializeApp(config);
  fb = { auth, a: auth.getAuth(app) };
  return fb;
}

// ---------- auth ----------
export async function onUser(cb) {
  if (DEMO) {
    cb({ email: 'antony@aubergine.co', name: 'Antony (demo)' });
    return () => {};
  }
  const { auth, a } = await firebase();
  return auth.onAuthStateChanged(a, (u) => cb(u ? { email: u.email, name: u.displayName } : null));
}
export async function signIn() {
  const { auth, a } = await firebase();
  const provider = new auth.GoogleAuthProvider();
  provider.setCustomParameters({ hd: ALLOWED, prompt: 'select_account' });
  await auth.signInWithPopup(a, provider);
}
export async function signOut() {
  if (DEMO) return location.reload();
  const { auth, a } = await firebase();
  await auth.signOut(a);
}

// ---------- data ----------
const demoState = {
  projects: [
    { ...demoReport.project, summary: { sprint: demoReport.sprint, kpis: demoReport.kpis, generatedAt: demoReport.generatedAt } },
  ],
  connections: [{ id: 'clockifyreports.atlassian.net', source: 'jira', site: 'clockifyreports.atlassian.net', email: 'antony@aubergine.co', accountName: 'Antony Francis' }],
};
const wait = (v, ms = 250) => new Promise((r) => setTimeout(() => r(structuredClone(v)), ms));

async function call(name, data) {
  if (DEMO) return demoCall(name, data);
  const { a } = await firebase();
  const user = a.currentUser;
  if (!user) throw new Error('Sign in with your Google work account.');
  const res = await fetch(`/api/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify(data || {}),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status}).`);
  return body;
}

function demoCall(name, data) {
  switch (name) {
    case 'whoami': return wait({ email: 'antony@aubergine.co', isAdmin: true, canAddProjects: true });
    case 'listProjects': return wait({ projects: demoState.projects });
    case 'getReport': return wait(demoReport, 400);
    case 'listConnections': return wait({ connections: demoState.connections });
    case 'addProject':
      return Promise.reject(new Error('Demo mode: adding projects works once Sprint Hub is deployed to Firebase.'));
    case 'saveConnection':
    case 'saveClickUpConnection':
      return Promise.reject(new Error('Demo mode: Jira connections are saved once Sprint Hub is deployed to Firebase.'));
    default: return wait({ ok: true });
  }
}

export const api = {
  whoami: () => call('whoami'),
  listProjects: () => call('listProjects'),
  getReport: (projectId, sprintId, refresh, weeks) => call('getReport', { projectId, sprintId, refresh, weeks }),
  addProject: (url, name) => call('addProject', { url, name }),
  removeProject: (projectId) => call('removeProject', { projectId }),
  renameProject: (projectId, name) => call('renameProject', { projectId, name }),
  listConnections: () => call('listConnections'),
  saveConnection: (site, email, token) => call('saveConnection', { site, email, token }),
  saveClickUpConnection: (token) => call('saveClickUpConnection', { token }),
  removeConnection: (id) => call('removeConnection', { id }),
};
