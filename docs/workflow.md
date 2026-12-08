# Workflow rules

## Approve work before an agent starts

A visitor's issue form gives maintainers a proposal and acceptance criteria. A maintainer classifies the change independently and then controls whether it is AI Ready. A dependency addition, major game refactor, architectural change, or save-format change needs engineer approval before it can become AI Ready. The executable function `decideAgentStart` implements that decision.

For game-only changes that still require engineer review, label the pull request `needs-engineer-review` during triage. The change-scope workflow also detects protected files, including dependency manifests, lockfiles, app configuration, the dashboard, and shared packages.

## Enforce the patch boundary

The publisher must run this against the proposed Git tree before pushing a branch or updating a PR.

```sh
pnpm check:agent-patch <base-commit> <candidate-commit>
```

The command checks changed paths and file modes from the merge base. It accepts regular files within `game/src/` and `game/assets/`. Protected paths, nested manifests and configuration, symlinks, and submodules fail the check. Renames are checked as a removal and an addition. Label automation-created PRs `agent-authored` so GitHub repeats the check against the candidate commit.

An engineer handles approved changes outside the agent's write scope through the protected PR path. On a protected-path PR, an engineer listed in `ENGINEER_LOGINS` approves the exact commit in GitHub. An owner, member, or collaborator then posts `/check-policy` on the PR to refresh its status. Run the same command again if that review is withdrawn. A new commit reruns policy automatically and requires fresh approval. The policy workflow runs from the default branch and reads Git objects without executing the candidate code.

## Verify a live release

The first hosted walkthrough will add one-step undo. QA should catch a missing parcel after undo, publish the failure evidence, and rerun the same test after the developer fixes the PR. The reviewer and QA results must refer to the current PR head. The merge request must use that head as a precondition. The Released stage requires a successful smoke test against the expected game build at its production URL.
