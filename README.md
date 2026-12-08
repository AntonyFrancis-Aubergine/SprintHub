# Sprint Hub

Live sprint reports for every Aubergine project, from **Jira** or **ClickUp**, in one place. It runs entirely on free tiers:

- **Cloudflare Pages** hosts the site, and its **Pages Functions** call Jira live (free plan: 100,000 requests a day).
- **Cloudflare KV** stores the project list, Jira connections and a short-lived report cache.
- **Firebase Authentication** (Spark plan, free) provides Google sign-in. Only `@aubergine.co` accounts get in.

What it does:

- Admins paste a Jira board link to add a project. Any Jira Cloud site works.
- Each project has a sprint report:
  - Sprint status and the issue list
  - Production releases
  - Velocity
  - Feature-wise estimated vs actual
  - Bugs
  - What to fix
- Data is read live from Jira. It's cached for 10 minutes for active sprints and 24 hours for closed ones. **Refresh from Jira** forces an update.

```
web/                 React + Vite front end
functions/api/       Cloudflare Pages Function: the /api/* endpoints
lib/                 Jira client, report builder, Firebase token check, API routes
test/                node --test suites (fake Jira + fake Google keys)
wrangler.toml        Cloudflare config (vars + KV binding)
```

## Preview with demo data

```bash
cd web && npm install && npm run demo      # http://localhost:5173
```

## One-time setup (about 15 minutes, no card needed)

1. **Create a free Cloudflare account** at https://dash.cloudflare.com/sign-up.

2. **Install and log in** from this folder:
   ```bash
   npm install
   npm --prefix web install
   npx wrangler login
   ```

3. **Create the storage:**
   ```bash
   npx wrangler kv namespace create SPRINTHUB
   ```
   Paste the `id` it prints into `wrangler.toml`, replacing `REPLACE_WITH_KV_NAMESPACE_ID`.

4. **Firebase web config:**
   - Open `web/.env.local`.
   - Paste the `apiKey`. To find it: Firebase console → Project settings → Your apps → "Jira dashboards" → SDK setup and configuration → Config.
   - The other values are already filled in for `auberginejiradashboards`.

5. **Create the Pages project and deploy:**
   ```bash
   npx wrangler pages project create sprint-hub --production-branch main
   npm run deploy
   ```
   Wrangler prints the live URL, usually `https://sprint-hub.pages.dev`.

6. **Allow sign-in from that URL:** Firebase console → Authentication → Settings → Authorized domains → Add domain, e.g. `sprint-hub.pages.dev`.

7. **In the app:**
   - Go to **Settings** and add a Jira connection: the site (`clockifyreports.atlassian.net`), your Atlassian email, and an API token from https://id.atlassian.com/manage-profile/security/api-tokens.
   - Go to **Projects → Add project** and paste a board link, e.g. `https://clockifyreports.atlassian.net/jira/software/projects/CR/boards/2`.

Redeploy after any change with `npm run deploy`.

## GitHub repo + automatic deploys (CI/CD)

`.github/workflows/deploy.yml` runs on every push:

- **Pull requests:** run the tests and the build.
- **Pushes to `main`:** run the tests, build, and deploy to Cloudflare Pages.

One-time setup:

1. Create a **private** repo on GitHub (e.g. `sprint-hub`) and push this folder to it. `web/.env.local` is git-ignored, so the API key never goes into the repo.
2. In the repo, go to **Settings → Secrets and variables → Actions → New repository secret** and add:

   | Secret | Where to get it |
   |---|---|
   | `CLOUDFLARE_API_TOKEN` | Cloudflare dashboard → My Profile → API Tokens → Create Token → **Edit Cloudflare Workers** template (covers Pages) |
   | `CLOUDFLARE_ACCOUNT_ID` | `npx wrangler whoami`, or the Account ID on the Cloudflare dashboard's Workers & Pages page |
   | `VITE_FIREBASE_API_KEY` | The same value as in your `web/.env.local` |

3. Push to `main`. You can watch the deploy in the repo's **Actions** tab.

After that, change code, push, and it's live in about a minute. No more zips.

## Admins and access

These are set in `wrangler.toml` under `[vars]`:

- `ALLOWED_DOMAIN`: only Google accounts on this domain can sign in.
- `ADMIN_EMAILS`: comma-separated. Admins can add or remove projects and Jira connections. Everyone else on the domain can view.

Redeploy after changing them.

## ClickUp projects

1. **Settings → Add a ClickUp connection:** paste a personal API token (ClickUp → avatar → Settings → Apps → API Token). One token covers every workspace it can see.
2. **Add project:** paste the link of the **sprint folder**, e.g. `https://app.clickup.com/1234567/v/f/9011111/9010000`. A link to any sprint list inside it, or a board view of it, works too.

How ClickUp maps onto the report:

| Report | ClickUp source |
|---|---|
| Sprints | Lists in the folder, ordered by their start date (Sprints ClickApp) |
| Points | Sprint Points ClickApp (`points`) |
| Feature / epic | A custom field named Epic, Feature or Module; otherwise the parent task |
| Estimated vs actual | Time estimate vs time tracked, if the team tracks time |
| Committed | Points of tasks that existed at sprint start. ClickUp keeps no sprint snapshot. |
| Carry-over aging | How many recent sprint lists a task is in (tasks in multiple lists) |
| Flow | Time in Status ClickApp |
| Releases | Not available. ClickUp has no Jira-style versions, so the section is hidden. |

## Kanban boards (no sprints)

Jira **Kanban boards**, and ClickUp folders or lists with no sprint dates, get a **Kanban flow report** automatically. It has a period picker (last 1, 2, 4, 8 or 12 weeks) and shows:

- **Throughput:** items finished per week, the Kanban version of velocity.
- **Cumulative flow:** To do / In progress / Review & QA / Done, day by day.
- **Cycle time:** a scatter of finished items with 50% and 85% lines.
- **Work item age:** open items older than the 85th percentile are flagged.
- **Created vs finished** per week.
- **WIP** by status and by person, plus average time in status.
- **Feature-wise estimated vs actual** and **bugs**.
- **What to fix next**, and a draft **project update email** in place of the sprint email.

For Jira this comes from each issue's status history. For ClickUp, cycle time and cumulative flow need the **Time in Status** ClickApp; without it, cycle time is measured from creation.

## Adding more projects

Paste any of these:

- A board link: `…/jira/software/projects/KEY/boards/ID`
- A classic board link: `…/secure/RapidBoard.jspa?rapidView=ID`
- A project link or an issue link. Sprint Hub picks the project's scrum board.

If a board is on a different Jira site, add a connection for that site first.

## Security notes

- Every `/api/*` call checks the user's Firebase ID token: signature against Google's keys, Firebase project, expiry and email domain.
- Jira API tokens live only in Cloudflare KV. They're never returned to the browser.
- Use a Jira account that only needs read access to the boards.

## Free-tier limits (plenty for this use)

| Service | Free allowance |
|---|---|
| Pages Functions | 100,000 requests/day |
| KV | 100,000 reads/day, 1,000 writes/day |
| Firebase Auth | 50,000 monthly active users |

## How the numbers work

- **Story points:** the board's own estimation field, auto-detected when you add the project.
- **Velocity:** comes from Jira's velocity and sprint reports.
- **Feature-wise estimated vs actual:** issues grouped by epic over the last 10 sprints.
  - If the team logs time in Jira, this shows original estimate vs hours logged.
  - Otherwise it shows story points planned vs points delivered.

## Tests

```bash
npm test
```
