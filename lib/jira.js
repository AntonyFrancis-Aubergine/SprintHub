// Minimal Jira Cloud REST client using an Atlassian account email + API token.
export class JiraError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function jiraClient({ site, email, token, fetchImpl = (...a) => fetch(...a) }) {
  const base = `https://${site}`;
  const auth = 'Basic ' + btoa(unescape(encodeURIComponent(`${email}:${token}`)));

  async function get(path, params) {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    const res = await fetchImpl(base + path + qs, {
      headers: { Authorization: auth, Accept: 'application/json' },
    });
    if (!res.ok) {
      let detail = '';
      try {
        const body = await res.json();
        detail = (body.errorMessages || []).join(' ') || body.message || '';
      } catch { /* not JSON */ }
      if (res.status === 401) throw new JiraError(`Jira rejected the credentials for ${site}. Check the email and API token in Settings.`, 401);
      if (res.status === 403) throw new JiraError(`The Jira account for ${site} does not have access to this resource.`, 403);
      if (res.status === 404) throw new JiraError(`Not found on ${site}${detail ? ': ' + detail : ''}`, 404);
      throw new JiraError(`Jira ${res.status} on ${path}${detail ? ': ' + detail : ''}`, res.status);
    }
    return res.json();
  }

  // Agile endpoints paginate with startAt / isLast.
  async function getAllAgile(path, params = {}, key = 'values', cap = 500) {
    const out = [];
    let startAt = 0;
    for (;;) {
      const page = await get(path, { ...params, startAt, maxResults: 50 });
      const items = page[key] || [];
      out.push(...items);
      startAt += items.length;
      const total = page.total ?? Infinity;
      if (page.isLast || items.length === 0 || startAt >= total || out.length >= cap) break;
    }
    return out;
  }

  // Enhanced JQL search (/rest/api/3/search/jql) paginates with nextPageToken.
  async function searchJql(jql, fields, cap = 500, expand) {
    const out = [];
    let nextPageToken;
    do {
      const params = { jql, fields: fields.join(','), maxResults: expand ? 50 : 100 };
      if (expand) params.expand = expand;
      if (nextPageToken) params.nextPageToken = nextPageToken;
      const page = await get('/rest/api/3/search/jql', params);
      out.push(...(page.issues || []));
      nextPageToken = page.nextPageToken;
    } while (nextPageToken && out.length < cap);
    return out;
  }

  return {
    myself: () => get('/rest/api/3/myself'),
    board: (id) => get(`/rest/agile/1.0/board/${id}`),
    boardConfig: (id) => get(`/rest/agile/1.0/board/${id}/configuration`),
    boardsForProject: (key) => getAllAgile('/rest/agile/1.0/board', { projectKeyOrId: key }),
    project: (key) => get(`/rest/api/3/project/${encodeURIComponent(key)}`),
    sprints: (boardId) => getAllAgile(`/rest/agile/1.0/board/${boardId}/sprint`, { state: 'active,closed,future' }),
    sprintIssues: (sprintId, fields) =>
      getAllAgile(`/rest/agile/1.0/sprint/${sprintId}/issue`, { fields: fields.join(',') }, 'issues'),
    velocity: (boardId) => get('/rest/greenhopper/1.0/rapid/charts/velocity', { rapidViewId: boardId }),
    sprintReport: (boardId, sprintId) =>
      get('/rest/greenhopper/1.0/rapid/charts/sprintreport', { rapidViewId: boardId, sprintId }),
    versions: (key) => get(`/rest/api/3/project/${encodeURIComponent(key)}/versions`),
    statuses: () => get('/rest/api/3/status'),
    // Kanban boards: the board's own filter is applied by the agile endpoint; jql narrows it further.
    boardIssues: (boardId, jql, fields, expand) =>
      getAllAgile(`/rest/agile/1.0/board/${boardId}/issue`, { jql, fields: fields.join(','), ...(expand ? { expand } : {}) }, 'issues', 400),
    searchJql,
  };
}
