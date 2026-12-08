import {
  asRecord,
  parseChangeContext,
} from "@ai-dflow/contracts/change-request";
import {
  changeRequestKinds,
  parseChangeRequest,
} from "@ai-dflow/contracts/intake";
import { assessChangeRequest } from "@ai-dflow/workflow/intake";
import { getGitHubRepository } from "./change-issue-url";

export class ImportIssueError extends Error {}

export function splitCriteria(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^(?:- \[[ xX]\] |[-*] |\d+\. )/, ""))
    .filter(Boolean);
}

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
    /^### (?:Kind of change|What should change\?|How can we tell it works\?)\s*$/m,
  );
  const selectedKind = Object.entries(changeRequestKinds).find(
    ([, label]) => label === parts[1]?.trim(),
  )?.[0];
  const change =
    parts.length === 4
      ? parseChangeRequest({
          kind: selectedKind,
          title: data["title"].replace(/^\[Game\]\s*/i, ""),
          proposal: parts[2]?.trim(),
          acceptance: parts[3]?.trim(),
        })
      : null;
  if (!change)
    throw new ImportIssueError(
      "This issue needs the Pocket Courier change form with its proposal and acceptance criteria.",
    );

  const assessment = assessChangeRequest(change);
  const context = parseChangeContext({
    version: 1,
    repository,
    issue,
    title: change.title,
    proposal: change.proposal,
    kind: assessment.kind,
    criteria: splitCriteria(change.acceptance),
  });
  if (!context)
    throw new ImportIssueError(
      assessment.message + " " + assessment.reasons.join(" "),
    );

  return {
    context,
    summary: assessment.message + " " + assessment.reasons.join(" "),
    submittedAt: new Date(data["created_at"]).toISOString(),
  };
}
