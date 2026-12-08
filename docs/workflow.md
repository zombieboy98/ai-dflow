# Workflow rules

## Check a request before creating a task

The dashboard records the submission and analysis steps for the current browser session. Rule-based analysis checks game scope, the proposal, and observable acceptance criteria. Valid scoped requests and requests routed for engineer review get a prefilled GitHub issue form. The visitor submits the issue before an engineer can import it.

The intake route permits one active analysis at a time and charges a 60-second cooldown when analysis starts. On Vercel, every instance shares a PostgreSQL slot and uses a keyed hash of the platform-provided IP for the cooldown. Rejected analyses release the slot. A timed lease recovers the slot if the process stops. Direct GitHub issues still go through maintainer triage. The developer runner gives an out-of-context request the exact reply `That is outside my context` before opening agent tools.

## Persist the full delivery flow

`prisma/schema.prisma` defines the workflow tables in the dedicated `delivery` schema. `pnpm db:push` syncs those tables using `DIRECT_URL`. The [Supabase history setup](../supabase/setup/delivery_history.sql) adds database constraints, read-only history views, and trusted write functions before the hosted workflow is enabled.

| Table             | Records                                                                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `change_requests` | The accepted proposal, acceptance criteria, analysis summary, and timestamps. Each row references a successfully created task.                |
| `tasks`           | GitHub issue and PR references, current stage, candidate and merge SHAs, and deployment or release details.                                   |
| `qa_runs`         | Many rows per task. Each run records its candidate SHA, check outcome, attempt, browser and viewport, and report, screenshot, or trace links. |
| `workflow_events` | Append-only timeline by request, including events before task creation. Each event records its stage, time, actor, and evidence reference.    |

The trusted workflow service calls `create_delivery_task` after validation succeeds and a GitHub issue exists. It creates the task, accepted request, and the first three timeline events in one transaction. Rejected proposals and abandoned handoffs leave no history rows. The cooldown stores a visitor hash and timestamp separately from history and carries no proposal content.

The public history views expose accepted requests, their chronological events, and their QA runs. The history dialog can use the task ID to load those records and link to the issue, PR, and release. Store public summaries and evidence links in the history tables. Keep agent conversations and private workflow inputs out of those records.

PostgreSQL allows one unfinished task at a time. `finish_delivery_task` records the terminal event and frees the task slot in one transaction. Failed QA runs remain visible after a repair. The merge gate uses a passing run on the current PR head. The hosted handoff and dashboard history view will connect these tables to the existing intake and taskboard.

## Approve work before an agent starts

At **Engineer sign-in**, a signed-in engineer can import an open issue from the configured repository. The server rechecks intake and saves one versioned change request object with the repository, issue number, title, proposal, classified kind, and acceptance criteria.

- **Needs Engineer Approval** applies to dependency, refactor, architecture, and save-format requests. Approving one records an engineer event and moves it to **Needs AI Ready**.
- **Needs AI Ready** requires an approved game-only implementation scope, its own verifiable criteria, and exact writable files. Saving a valid scope sets **AI Ready** and moves the task to Todo.
- **AI Ready** makes the same request object and approved scope available to the Developer, Reviewer, and QA roles. They use the approved scope to implement, review, and verify the current candidate. The runner rejects a request whose identity or scope differs from the approval.

Engineer actions use a password-only server session. The trusted application calls the database functions. Public requests can submit the four intake form fields. The server derives whether engineer approval is required from the classified kind. Visitor-supplied readiness, approvals, and tool permissions are rejected. The Dev Agent retains its existing file permissions and receives no credentials.

For game-only changes that still require engineer review, label the pull request `needs-engineer-review` during triage. The change-scope workflow also detects protected files, including dependency manifests, lockfiles, app configuration, the dashboard, and shared packages.

## Agent roles and enforced limits

The role runner loads one skill from `agents/skills/` into each request. The TypeScript broker checks every tool call and validates every role response. A change to the approved title or acceptance criteria requires fresh approval.

| Role      | Allowed work                                                                            | Enforced limits                                                                                                                              |
| --------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Developer | Read eligible game files at the assigned commit and return proposed file edits          | The broker accepts edits only to the specific game files in the approved scope. The publisher checks the resulting Git paths and file modes. |
| Reviewer  | Read the assigned diff and eligible game files, then return a verdict and line findings | Findings must use valid lines in the diff. The broker accepts the verdict and findings fields only.                                          |
| QA        | Read Playwright evidence for the assigned candidate and propose a test plan             | The observation tool is bound to the assigned head. The trusted harness owns the test outcome.                                               |

The role tool list excludes shell, credential, GitHub write, and deployment access. The merge gate requires current issue approval, a review approval, passing QA, and required checks at the same head. A reproduced failure can trigger two repairs. Infrastructure errors go to CI retry and leave the repair budget intact.

The local walkthrough uses deterministic role adapters and real Chromium tests with routed candidate assets. The hosted model adapter, isolated candidate worker, and scoped Playwright MCP connection are separate integration work.

## Enforce the patch boundary

The publisher must run this against the proposed Git tree before pushing a branch or updating a PR.

```sh
pnpm check:agent-patch <base-commit> <candidate-commit>
```

The command checks changed paths and file modes from the merge base. It accepts regular files within `game/src/` and `game/assets/`. Protected paths, nested manifests and configuration, symlinks, and submodules fail the check. Renames are checked as a removal and an addition. Label automation-created PRs `agent-authored` so GitHub repeats the check against the candidate commit.

An engineer handles approved changes outside the agent's write scope through the protected PR path. On a protected-path PR, an engineer listed in `ENGINEER_LOGINS` approves the exact commit in GitHub. An owner, member, or collaborator then posts `/check-policy` on the PR to refresh its status. Run the same command again if that review is withdrawn. A new commit reruns policy automatically and requires fresh approval. The policy workflow runs from the default branch and reads Git objects without executing the candidate code.

## Verify a live release

The first hosted walkthrough will add one-step undo. QA should catch a missing parcel after undo, publish the failure evidence, and rerun the same test after the developer fixes the PR. The reviewer and QA results must refer to the current PR head. The merge request must use that head as a precondition. The Released stage requires a successful smoke test against the expected game build at its production URL.
