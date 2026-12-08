import {
  asRecord,
  parseChangeContext,
} from "@ai-dflow/contracts/change-request";
import {
  changeRequestKinds,
  DECLINED_CHANGE_REPLY,
  parseChangeRequest,
} from "@ai-dflow/contracts/intake";
import { handleChangeRequest } from "@ai-dflow/workflow/intake";
import { confirmedStoryTime } from "./change-draft";
import { getGitHubRepository } from "./github-repository";

export class ImportIssueError extends Error {}

export async function readGitHubChangeRequest(issue: number) {
  const repoUrl = getGitHubRepository();
  if (!repoUrl)
    throw new ImportIssueError(
      "Connect a GitHub repository before importing an issue.",
    );

  const repository = repoUrl.pathname.replace(/^\/|\/$/g, "").toLowerCase();
  const response = await fetch(
    `https://api.github.com/repos/${repository}/issues/${issue}`,
    {
      headers: { accept: "application/vnd.github+json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (response.status === 404)
    throw new ImportIssueError(
      "That issue could not be found in the configured repository.",
    );
  if (!response.ok)
    throw new ImportIssueError(
      "GitHub could not load that issue. Try again later.",
    );

  const data = asRecord((await response.json()) as unknown);
  if (
    !data ||
    data["state"] !== "open" ||
    Object.hasOwn(data, "pull_request") ||
    typeof data["title"] !== "string" ||
    typeof data["body"] !== "string" ||
    typeof data["created_at"] !== "string" ||
    !Number.isFinite(Date.parse(data["created_at"]))
  ) {
    throw new ImportIssueError("Choose an open change request issue.");
  }

  const parts = data["body"].split(
    /^### (?:Kind of change|What should change\?|Why should it change\?|How can we tell it works\?|Dashboard confirmation)\s*$/m,
  );
  const selectedKind = Object.entries(changeRequestKinds).find(
    ([, label]) => label === parts[1]?.trim(),
  )?.[0];
  const change =
    parts.length === 6
      ? parseChangeRequest({
          kind: selectedKind,
          title: data["title"].replace(/^\[Game\]\s*/i, ""),
          proposal: parts[2]?.trim(),
          benefit: parts[3]?.trim(),
          acceptance: parts[4]?.trim(),
        })
      : null;
  if (!change)
    throw new ImportIssueError(
      "This issue needs the Pocket Courier change form with its proposal and acceptance criteria.",
    );

  const decision = handleChangeRequest(change);
  if (decision === false) throw new ImportIssueError(DECLINED_CHANGE_REPLY);
  const requesterApprovedAt = confirmedStoryTime(
    decision,
    repository,
    parts[5]?.trim() ?? "",
    Date.parse(data["created_at"]),
  );
  if (!requesterApprovedAt) {
    throw new ImportIssueError(
      "This issue has no valid dashboard confirmation. Submit a new task from the dashboard chat.",
    );
  }
  const context = parseChangeContext({
    ...decision,
    repository,
    issue,
    requesterApprovedAt,
  });
  if (!context) throw new ImportIssueError(DECLINED_CHANGE_REPLY);

  return {
    context,
    summary: decision.analysisSummary,
    submittedAt: new Date(data["created_at"]).toISOString(),
  };
}
