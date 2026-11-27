// Parse any Jira link a PM is likely to paste into { site, projectKey, boardId }.
// Supported:
//   https://acme.atlassian.net/jira/software/projects/CR/boards/2
//   https://acme.atlassian.net/jira/software/c/projects/CR/boards/2/backlog
//   https://acme.atlassian.net/secure/RapidBoard.jspa?rapidView=2&projectKey=CR
//   https://acme.atlassian.net/jira/software/projects/CR/summary   (no board -> looked up)
//   https://acme.atlassian.net/browse/CR-123                        (no board -> looked up)
export function parseJiraUrl(input) {
  let u;
  try {
    u = new URL(String(input || '').trim());
  } catch {
    throw new Error('That does not look like a link. Paste the full Jira board URL.');
  }
  if (u.protocol !== 'https:') throw new Error('Jira links must start with https://');
  const site = u.hostname.toLowerCase();
  if (!/^[a-z0-9-]+\.atlassian\.net$/.test(site)) {
    throw new Error('Only Jira Cloud sites (something.atlassian.net) are supported.');
  }
  const path = u.pathname;
  let projectKey = null;
  let boardId = null;

  const proj = path.match(/\/projects\/([A-Za-z][A-Za-z0-9_]+)/);
  if (proj) projectKey = proj[1].toUpperCase();
  const board = path.match(/\/boards\/(\d+)/);
  if (board) boardId = Number(board[1]);

  const rapid = u.searchParams.get('rapidView');
  if (!boardId && rapid && /^\d+$/.test(rapid)) boardId = Number(rapid);
  const pk = u.searchParams.get('projectKey');
  if (!projectKey && pk) projectKey = pk.toUpperCase();

  const browse = path.match(/\/browse\/([A-Za-z][A-Za-z0-9_]+)-\d+/);
  if (!projectKey && browse) projectKey = browse[1].toUpperCase();

  if (!projectKey && !boardId) {
    throw new Error('Could not find a project or board in that link. Open the sprint board in Jira and copy its URL.');
  }
  return { site, projectKey, boardId };
}
