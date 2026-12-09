import type { AgentOutputs } from "@ai-dflow/contracts/agents";
import { asRecord } from "@ai-dflow/contracts/change-request";
import {
  listGithub,
  number,
  record,
  type GithubApi,
} from "../developer/github.ts";
import type { ReviewVerdict } from "../../dashboard/src/services/code-review-service.ts";

export type CodeReview = AgentOutputs["reviewer"];

type PullReviewTarget = Readonly<{ taskId?: string; pr: number; head: string }>;

function marker({ taskId, pr, head }: PullReviewTarget) {
  return `AI-DFlow code review for ${taskId ?? `PR #${pr}`} at ${head}`;
}

export async function findPublishedReview(
  api: GithubApi,
  pullPath: string,
  target: PullReviewTarget,
): Promise<{ id: number; verdict: ReviewVerdict } | null> {
  const reviews = await listGithub(api, `${pullPath}/reviews`);
  for (const review of reviews) {
    const body = review["body"];
    if (
      review["commit_id"] !== target.head ||
      review["state"] !== "COMMENTED" ||
      asRecord(review["user"])?.["login"] !== "github-actions[bot]" ||
      typeof body !== "string"
    )
      continue;
    const [first, verdict] = body.split("\n", 2);
    if (
      first !== marker(target) ||
      (verdict !== "approve" && verdict !== "request-changes")
    )
      continue;
    return { id: number(review["id"]), verdict };
  }
  return null;
}

function findingText(message: string) {
  return message
    .replace(/[\r\n]+/g, " ")
    .replace(/[\\`*_{}\[\]()#+.!|>@<~-]/g, "\\$&");
}

export async function publishReview(
  api: GithubApi,
  pullPath: string,
  target: PullReviewTarget,
  review: CodeReview,
): Promise<{ id: number; verdict: ReviewVerdict }> {
  const existing = await findPublishedReview(api, pullPath, target);
  if (existing) return existing;
  const findings = review.findings
    .map(({ category, path, line, message }) => {
      const location = path.replace(/[`\r\n]/g, "");
      return `- **${category}** · \`${location}:${line}\` · ${findingText(message)}`;
    })
    .join("\n");
  const posted = record(
    await api(`${pullPath}/reviews`, "POST", {
      event: "COMMENT",
      commit_id: target.head,
      body: `${marker(target)}\n${review.verdict}\n\n${findings || "No blocking findings."}`,
    }),
  );
  if (posted["commit_id"] !== target.head || posted["state"] !== "COMMENTED") {
    throw new Error(
      "GitHub did not confirm the review for the requested commit",
    );
  }
  return { id: number(posted["id"]), verdict: review.verdict };
}
