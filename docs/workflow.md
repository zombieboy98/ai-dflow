# Workflow rules

## Check a request before creating a task

The chat calls the `IntakeAgent` interface in `agents/src/intake.ts`. Its Responses adapter uses structured output to return a denial, one follow-up question, or a complete task draft. For out-of-scope requests the API returns `false` and the chat replies `You are not authorized for that request.` **Modify in chat** returns to the conversation. **Approve task** confirms the exact draft and creates the task directly in Supabase. **Reject task** discards the draft.

The server checks protected scope in the request and in the returned draft before it signs anything. Known engineering requirements survive follow-up turns and revisions. The intake agent has no tools or ability to sign, save, publish, or assign work. At confirmation the server rechecks the signed draft. The Dev Agent's approved file scope and GitHub patch checks enforce the game-only write boundary. Protected app changes go through the engineer workflow.

The intake route permits one active analysis at a time and charges a 60-second cooldown when a new conversation starts. A signed token authorizes each follow-up or revision turn. Retrying the same token is subject to its own cooldown. On Vercel, every instance shares a PostgreSQL slot and uses a keyed hash of the platform-provided IP for new conversations. Rejected analyses release the slot. A timed lease recovers the slot if the process stops. Once a task is active, the hosted handler keeps new intake closed until that task finishes. The developer runner gives an out-of-context request the exact reply `That is outside my context` before opening agent tools.

## Persist the full delivery flow

`prisma/schema.prisma` defines the workflow tables in the dedicated `delivery` schema. `pnpm db:push` syncs those tables using `DIRECT_URL`. The [Supabase history setup](../supabase/setup/delivery_history.sql) adds database constraints, read-only history views, and trusted write functions before the hosted workflow is enabled.

| Table             | Records                                                                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `change_requests` | The accepted proposal, acceptance criteria, analysis summary, and timestamps. Each row references a successfully created task.                |
| `tasks`           | GitHub issue and PR references, current stage, candidate and merge SHAs, and deployment or release details.                                   |
| `qa_runs`         | Many rows per task. Each run records its candidate SHA, check outcome, attempt, browser and viewport, and report, screenshot, or trace links. |
| `workflow_events` | Append-only timeline by request, including events before task creation. Each event records its stage, time, actor, and evidence reference.    |

The dashboard connects over PostgreSQL using `DATABASE_URL`. The trusted workflow service calls `create_delivery_task` after validation and requester approval. It saves the versioned request, approval timestamp, task, and initial events in one transaction. Chat-created tasks use their database UUID as identity and can be picked up before a GitHub issue exists. Repeating the approval of the same draft returns the existing task. Drafts and rejected proposals leave no history rows. The cooldown stores a visitor hash and timestamp separately from history and carries no proposal content.

The public history views expose accepted requests, their chronological events, and their QA runs. The taskboard loads saved requests and recent events from those views and refreshes after approval. Its detail dialog links to the GitHub issue and PR when available. Store public summaries and evidence links in the history tables. Keep agent conversations and private workflow inputs out of those records.

PostgreSQL allows one unfinished task at a time. The intake dialog shows whether the shared slot is occupied and disables submission while it is busy. Reactivating a blocked task requires an engineer and uses the same slot lock as intake and task creation. `finish_delivery_task` records the terminal event and frees the task slot in one transaction. Failed QA runs remain visible after a repair. The merge gate uses a passing run on the current PR head. The hosted handoff and dashboard history view will connect these tables to the existing intake and taskboard.

## Approve work before an agent starts

Approved scoped chat requests enter **AI Ready** and Todo. The database grants those tasks a fixed list of Pocket Courier source files. At **Engineer sign-in**, a signed-in engineer can also import a confirmed issue from the configured repository or approve a task that needs engineering review.

- **Needs Engineer Approval** applies to dependency, refactor, architecture, and save-format requests. Approving one records an engineer event and moves it to **Needs AI Ready**.
- **Needs AI Ready** requires an approved game-only implementation scope, its own verifiable criteria, and exact writable files. Saving a valid scope sets **AI Ready** and moves the task to Todo.
- **AI Ready** makes the same request object and approved scope available to the Developer, Reviewer, and QA roles. They use the approved scope to implement, review, and verify the current candidate. The runner rejects a request whose identity or scope differs from the approval.

Engineer actions use a password-only server session. The trusted application calls the database functions. Public requests can submit only the intake fields. The server derives whether engineer approval is required from the classified kind. Visitor-supplied readiness, approvals, and tool permissions are rejected. The Dev Agent retains its existing file permissions and receives no credentials.

For game-only changes that still require engineer review, label the pull request `needs-engineer-review` during triage. The change-scope workflow also detects protected files, including dependency manifests, lockfiles, app configuration, the dashboard, and shared packages.

## Agent roles and enforced limits

The role runner loads one skill from `agents/skills/` into each request. The TypeScript broker checks every tool call and validates every role response. A change to the approved title or acceptance criteria requires fresh approval.

| Role      | Allowed work                                                                            | Enforced limits                                                                                                                              |
| --------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Developer | Read eligible game files at the assigned commit and return proposed file edits          | The broker accepts edits only to the specific game files in the approved scope. The publisher checks the resulting Git paths and file modes. |
| Reviewer  | Read the assigned diff and eligible game files, then return a verdict and line findings | Findings must use a supported substantive category and cite changed lines. The broker accepts the verdict and findings fields only.          |
| QA        | Read Playwright evidence for the assigned candidate and propose a test plan             | The observation tool is bound to the assigned head. The trusted harness owns the test outcome.                                               |

The role tool list excludes shell, credential, GitHub write, and deployment access. The merge gate requires current issue approval, a review approval, passing QA, and required checks at the same head. A reproduced failure can trigger two repairs. Infrastructure errors go to CI retry and leave the repair budget intact.

The local walkthrough uses real Chromium tests with routed candidate assets. The default run uses deterministic adapters. The optional model run sends approved game source, the candidate diff, or browser evidence to its corresponding role in a single structured Responses request. The trusted Chromium result remains the QA gate. Hosted QA remains separate integration work.

## Run the Developer Agent

1. Use one GitHub App with **Actions**, **Contents**, and **Pull requests** set to **Read and write** under **Repository permissions**. Install it on the demo repository only and approve any permissions change on the installation. The workflow uses the GitHub API and needs no webhook or OAuth setup. Generate a private key in the App settings. Copy the App ID from those settings and the installation ID from the URL of the installed App's configuration page. [GitHub App permissions](https://docs.github.com/en/apps/maintaining-github-apps/modifying-a-github-app-registration#changing-the-permissions-of-a-github-app)
2. Open the repository's **Settings → Secrets and variables → Actions**. Set variables `DEV_DISPATCH_APP_ID`, `DEV_DISPATCH_INSTALLATION_ID`, and `ENGINEER_LOGINS`. Set secrets `DEV_DISPATCH_PRIVATE_KEY` (the entire PEM file), `DATABASE_URL` (the Supabase transaction pooler connection), and `OPEN_ROUTER_KEY`. Create the `agent-authored` label in the repository.
3. Set the same three `DEV_DISPATCH_*` values in the dashboard's server-side Vercel environment for automatic dispatch. The dashboard requests a token with Actions access. The publishing job requests a token with Contents and Pull requests access. Both tokens are scoped to the demo repository. For local dispatch, wrap the entire multiline PEM in double quotes in the dashboard environment file. In Vercel and GitHub Actions, paste the PEM contents as the value. The workflow and dashboard must both be deployed.
4. Apply [developer worker SQL](../supabase/setup/developer_worker.sql) using the Supabase SQL Editor after the intake and history setup. Keep `DIRECT_URL` for Prisma CLI commands.
5. Approve an eligible draft in the dashboard, or mark an engineer-approved task **AI Ready**. The dashboard saves the task before asking GitHub to run the workflow for that exact task ID. The worker claims the task, generates a candidate, validates it, and records the draft PR in **Review**. Use **Resume Developer Agent** in the delivery flow to retry the saved task after a dispatch failure or an unconfirmed dispatch. The button becomes available after 60 seconds while the task is still **AI Ready** in **Todo**. If the dashboard cannot reach GitHub, use **Actions → Developer Agent → Run workflow** on `main` with both inputs blank to pick up the active eligible task manually.
6. To request a fix, an engineer on the `ENGINEER_LOGINS` list submits a **Request changes** review on the linked PR's current commit. Use the numeric review ID from the review link's `#pullrequestreview-…` anchor as the workflow's `review_id` input. The worker validates the review and updates the same PR. Feedback that expands the approved file scope requires engineer handling.

The candidate code runs in its own validation job without database, model, or App credentials. The shared QA verification action runs formatting, lint, TypeScript, unit tests, and production builds. It also runs Playwright and the Undo walkthrough before publishing a Developer candidate and on pushes to `main`. Pull request Verify uses the fast checks. Task-specific UI testing by the hosted QA agent remains a separate step to implement. ESLint enforces the source-comment and inline-override rules for JavaScript and TypeScript and rejects console calls in game code. The read-only Reviewer focuses on behavioral correctness, security, data integrity, reliability, and concrete production or maintainability risks. The publishing job recreates and verifies the exact commit without running its code. The App token is scoped to the demo repository. The worker publishes to `agent/<task-id>` and hands the recorded commit to Code Reviewer.

A generation or validation failure releases the task for another manual run. If a run is interrupted before publishing, rerun it or start a new run after the 40-minute claim expires. If a publishing attempt fails after the commit is pinned, use **Re-run failed jobs** on the same run within seven days so the publisher can recover the original candidate and resume safely.

The delivery flow shows **Idle** until there is work for a step. A saved task awaiting the developer or code reviewer shows **Pending**. Open a pending step or a taskboard card to see the same task timeline, newest event first. Durations use recorded start and end times for intake and developer attempts. Intake elapsed time includes time spent gathering clarification. Single-timestamp events appear as milestones.

## Run Code Reviewer

Apply [Code Reviewer SQL](../supabase/setup/code_reviewer.sql) after the Developer worker SQL to enable hosted code review and retries. The workflow reuses the repository's `DATABASE_URL` and `OPEN_ROUTER_KEY` secrets and the dashboard's existing dispatch App.

Successful Developer publication starts Code Reviewer for the exact PR commit. The analysis job reads the diff and uses a read-only GitHub token. A separate publishing job posts the verdict and findings as a GitHub review comment. Task history links to the exact review, the draft PR, and the review workflow. Engineer approval and hosted QA retain their own gates.

Pull requests targeting `main` also get a review when opened, reopened, marked ready, or updated. Same-repository branches in the reserved `agent/<task-id>` namespace use the Developer handoff. Other pull requests use their title, description, and changed files from GitHub. The workflow checks out the trusted base and treats the submitted patch as data, including for forks. It rechecks the PR head before publishing. Incomplete or oversized diffs require manual review.

The hosted sequence is Code review → QA → Merge. The reviewer provides a verdict and findings as a review comment. QA submits the formal GitHub approval after all acceptance criteria pass. GitHub enforces any additional formal review requirements configured on the base branch.

**Retry code review** appears if the reviewer has not claimed the commit after 60 seconds, if a queued or failed attempt has aged 60 seconds, or if a running claim expires after 15 minutes. The database reserves the retry for the current task and commit and accepts only one live review claim. Completed reviews stay attached to their commit. A new published fix starts a fresh review.

## Run hosted QA

Apply [QA worker SQL](../supabase/setup/qa_worker.sql) after the Code Reviewer SQL. A clean review of a task-linked PR starts QA for that commit. The smoke job runs the embedded Pocket Courier browser test on desktop and mobile without database or model credentials. The dashboard records the attempt and links to its workflow and Playwright evidence.

The smoke test checks movement, parcel delivery, level unlock, and progress persistence. QA also reads the acceptance criteria approved in the task. The browser checks cover supported courier, parcel, and drop-off marker colors in light and dark themes. Tests run from trusted workflow code against the reviewed game. Acceptance passes only when every approved criterion has coverage and passes on both desktop and mobile. If QA lacks a browser check for an approved criterion, the dashboard shows **Coverage missing** and the QA run identifies the uncovered criterion. Engineers can use **Resume QA** on the dashboard’s **Test** step to retry the current reviewed commit. To start the same workflow from GitHub, open **Actions → QA smoke tests → Run workflow** on `main` and provide the task ID and reviewed commit SHA.

After QA acceptance passes, a trusted QA job marks the PR ready and submits a GitHub approval for the tested commit. Once GitHub confirms the approval, QA calls the merge workflow directly. The merge workflow checks that the QA approval and tested head are still current, verifies mergeability against `main`, and requires the Change scope and Verify checks.

Enable **Allow GitHub Actions to create and approve pull requests** under the GitHub repository’s **Settings → Actions → General → Workflow permissions**. The QA job uses GitHub Actions to approve the PR because the Developer publishing App authored it. Enable strict up-to-date checks on `main` and keep the delivery App out of the ruleset bypass list. [GitHub Actions repository settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository)

## Enforce the patch boundary

The publisher checks the proposed Git tree against the task's approved paths before pushing. To run the standalone repository path and mode check locally, use the following command.

```sh
pnpm check:agent-patch <base-commit> <candidate-commit>
```

The command checks changed paths and file modes from the merge base. It accepts regular files within `game/src/` and `game/assets/`. Protected paths, nested manifests and configuration, symlinks, and submodules fail the check. Renames are checked as a removal and an addition. Label automation-created PRs `agent-authored` so GitHub repeats the check against the candidate commit.

An engineer handles approved changes outside the agent's write scope through the protected PR path. On a protected-path PR, an engineer listed in `ENGINEER_LOGINS` approves the exact commit in GitHub. An owner, member, or collaborator then posts `/check-policy` on the PR to refresh its status. Run the same command again if that review is withdrawn. A new commit reruns policy automatically and requires fresh approval. The policy workflow runs from the default branch and reads Git objects without executing the candidate code.

## Merge, build, and verify a live release

Apply [Release worker SQL](../supabase/setup/release_worker.sql) after QA setup. Add `GAME_ORIGIN` as a GitHub Actions repository variable with the public HTTPS origin of the production game. Keep Vercel’s Git integration enabled on `main` and enable the game project's Vercel system environment variables so its build can report `VERCEL_GIT_COMMIT_SHA`. [Vercel Git integration](https://vercel.com/docs/git)

The workflow merges the exact reviewed PR head. Vercel builds and deploys when the merge reaches the production branch. The release job checks the production game’s manifest for the exact merge SHA, then tags the commit and records the release with a link to the game.

Merge conflicts and a merge tree that differs from the reviewed candidate queue Developer recovery within the approved game scope. The Developer creates a fresh candidate from current `main`, and its new commit goes back through review and QA. The workflow records failure evidence and allows up to two automated repairs. Missing checks, required approvals, and deployment availability use a manual workflow retry after the blocker is resolved. To retry an already accepted task, open **Actions → Merge and release → Run workflow** on `main` with its task ID and tested PR head.
