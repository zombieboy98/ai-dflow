# AI Delivery Flow

Play Pocket Courier, suggest a change, and follow it from GitHub issue to production. AI Delivery Flow is an open-source demo of how agents can implement, review, test, repair, and release a small software change with evidence players can inspect.

This version includes a playable three-level puzzle, a local taskboard with sample history, executable agent limits, and a local walkthrough that captures the undo regression and repair in Playwright. The playable build starts before the undo feature.

## Run a fork locally

1. Install [Node.js 24](https://nodejs.org/en/download) and the pinned pnpm version with `npm install --global pnpm@10.34.9`.
2. Clone your fork and run these commands from its root.

   ```sh
   pnpm install --frozen-lockfile
   pnpm dev
   ```

3. Open [the dashboard](http://127.0.0.1:3000). The workspace also starts [the standalone game](http://127.0.0.1:5173). The local demo uses sample data and runs without service accounts or API keys.

Use the arrow keys, WASD, or on-screen controls to move. Pick up the parcel, then reach the green drop-off within the move limit. The dashboard saves unlocked levels, best scores, and the theme in your browser.

**Suggest a change** opens a chat about Pocket Courier. It asks for missing details, then shows the story and acceptance criteria for review. Use **Modify in chat** to revise the draft. To save approved tasks, apply the Supabase setup below and set `GITHUB_REPOSITORY_URL` and `DATABASE_URL` using [the dashboard environment example](dashboard/.env.example).

Set `OPEN_ROUTER_KEY` in the dashboard's server environment to enable OpenRouter intake. The local demo uses the rules adapter when no model provider is configured.

## Checks

```sh
pnpm check
pnpm exec playwright install chromium
pnpm test:e2e
pnpm demo:undo
```

`pnpm check` runs format, lint, type checks, unit tests, and both production builds. Playwright exercises keyboard and touch input, browser storage, and the task dialog. CI preserves screenshots and traces when browser tests fail.

`pnpm demo:undo` runs the Developer, Reviewer, and QA roles with local fixtures. It builds two temporary candidates and runs the same Playwright regression against each. Look under `test-results/undo/` for both reports and the first attempt's failure evidence. [Role limits and skills](docs/workflow.md#agent-roles-and-enforced-limits)

With `OPEN_ROUTER_KEY` or `OPENAI_API_KEY` set in the shell, run `pnpm demo:undo --models` to use GPT-6.1 Sol for the repair, GPT-6.1 Terra for review, and GPT-5.4 mini for QA planning. OpenRouter takes priority when both keys are set. The demo starts from the same seeded bug and runs the same Playwright regression in both modes.

## Repository layout

| Directory             | Responsibility                                              |
| --------------------- | ----------------------------------------------------------- |
| `dashboard/`          | Next.js taskboard and the parent side of the save bridge    |
| `game/`               | Vite app, deterministic puzzle engine, and levels           |
| `agents/`             | Role runner, capability checks, and curated role skills     |
| `packages/contracts/` | Validated save, iframe message, and agent contracts         |
| `packages/workflow/`  | Agent readiness, patch policy, and engineer approval checks |
| `qa/`                 | Playwright tests and required regression coverage           |
| `.github/`            | Issue form, checks, and the change-scope workflow           |

The game has zero third-party runtime dependencies. Its imports stay inside `game/src/` or use the shared save contract. Each TypeScript project inherits strict compiler settings. ESLint uses the recommended type-checked rules, Next.js Core Web Vitals rules, and React Hooks rules, and rejects source comments and inline lint overrides. Project decisions belong in the docs.

## Configure environment variables

Copy [`dashboard/.env.example`](dashboard/.env.example) to `dashboard/.env` when connecting the local dashboard to Supabase or OpenRouter. The sample demo runs without credentials.

For hosted use, set the dashboard values in Vercel and the worker credentials in GitHub Actions. Set the three `DEV_DISPATCH_*` variables in Vercel to enable automatic pickup. [Developer Agent setup](docs/workflow.md#run-the-developer-agent)

## Prototype the Supabase schema

In `dashboard/.env`, set `DATABASE_URL` to the Supabase transaction pooler for dashboard queries and `DIRECT_URL` to the direct or session-pooler connection for Prisma.

```sh
pnpm db:push
```

Prisma syncs the workflow tables in the `delivery` schema without generating migrations. Before enabling the hosted workflow, apply the intake and history SQL in the order below. If your fork already has the current history setup, apply the [intake availability setup](supabase/setup/intake_availability.sql) to add the shared status check and blocked task reactivation.

For **Engineer sign-in**, set `ENGINEER_PASSWORD` in the dashboard's server environment. Apply the intake SQL, history setup, and [engineer login limiter](supabase/setup/engineer_auth.sql) before enabling hosted approvals. The engineer screen can import a previously confirmed GitHub issue, approve engineering changes, and mark an engineer-scoped request AI Ready.

## Protect a hosted fork

1. In GitHub, enable Issues and Actions. In **Settings → Secrets and variables → Actions → Variables**, create `ENGINEER_LOGINS` with the GitHub usernames authorized to approve protected changes. Use a comma-separated list.
2. In **Settings → Rules → Rulesets**, require pull requests and the `policy/change-scope` and `lint, types, tests and builds` checks on `main`. GitHub needs an initial run before a check can be selected. Select GitHub Actions as the expected source where GitHub offers it. Enable stale review dismissal for rules requiring reviews. Organization-owned forks can also require an engineer team review for protected paths. [GitHub ruleset options](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)
3. Import the same repo into two Vercel projects with root directories `dashboard` and `game`. In the dashboard project's **Settings → Environment Variables**, set `GAME_ORIGIN` to the game project's HTTPS origin and set `GITHUB_REPOSITORY_URL` to the fork. Give the game project its own origin.
4. Run `pnpm db:push`, then apply the [intake SQL](supabase/migrations/20261208000000_change_request_rate_limit.sql), [history setup](supabase/setup/delivery_history.sql), and [intake availability setup](supabase/setup/intake_availability.sql). In the dashboard Vercel project's **Environment Variables**, set the server-only `DATABASE_URL` and `OPEN_ROUTER_KEY`. Keep `DIRECT_URL` in the Prisma CLI environment. The shared PostgreSQL lock blocks intake while a task is active and allows one new conversation per minute per public IP. Local development without Supabase uses an in-process analysis slot and a shared cooldown.
5. For the **Developer Agent** workflow, apply the [developer worker SQL](supabase/setup/developer_worker.sql) after the preceding SQL setup. Follow the [Developer Agent setup and runbook](docs/workflow.md#run-the-developer-agent) to configure the GitHub App and Actions credentials.

Inspired by [Lauren Tan's _All Code Is Slop (Except Mine)_](https://www.youtube.com/watch?v=O_zcc6Xl12g).
