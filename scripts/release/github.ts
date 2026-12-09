import { asRecord } from "@ai-dflow/contracts/change-request";
import {
  listGithub,
  record,
  sha,
  string,
  type GithubApi,
} from "../developer/github.ts";

export async function pullForRelease(
  api: GithubApi,
  repository: string,
  pr: number,
  taskId: string,
  head: string,
) {
  const path = `repos/${repository}/pulls/${pr}`;
  const pull = record(await api(path));
  const source = record(pull["head"]);
  const base = record(pull["base"]);
  if (
    sha(source["sha"]) !== head ||
    source["ref"] !== `agent/${taskId}` ||
    base["ref"] !== "main" ||
    string(record(source["repo"])["full_name"]).toLowerCase() !== repository ||
    string(record(base["repo"])["full_name"]).toLowerCase() !== repository
  )
    throw new Error("The linked PR no longer matches the reviewed commit");
  return { path, pull };
}

export async function releaseBase(api: GithubApi, repository: string) {
  const ref = record(await api(`repos/${repository}/git/ref/heads/main`));
  return sha(record(ref["object"])["sha"]);
}

export async function requiredChecks(
  api: GithubApi,
  repository: string,
  head: string,
  testMerge: string | null,
) {
  const result = await api(`repos/${repository}/commits/${head}/status`);
  const statuses = record(result)["statuses"];
  const scope =
    Array.isArray(statuses) &&
    statuses
      .map(asRecord)
      .find((status) => status?.["context"] === "policy/change-scope");
  if (
    !scope ||
    scope["state"] !== "success" ||
    asRecord(scope["creator"])?.["login"] !== "github-actions[bot]"
  )
    throw new Error("The required change scope check has not passed");

  const checkRuns = async (commit: string) => {
    const runs = record(
      await api(
        `repos/${repository}/commits/${commit}/check-runs?check_name=lint%2C%20types%2C%20tests%20and%20builds&per_page=100`,
      ),
    )["check_runs"];
    return Array.isArray(runs)
      ? runs
          .map(asRecord)
          .find(
            (check) =>
              check?.["head_sha"] === commit &&
              check["name"] === "lint, types, tests and builds" &&
              asRecord(check["app"])?.["slug"] === "github-actions",
          )
      : undefined;
  };
  const verification =
    (testMerge ? await checkRuns(testMerge) : undefined) ??
    (await checkRuns(head));
  if (
    verification?.["conclusion"] !== "success" ||
    verification["status"] !== "completed"
  )
    throw new Error("The required Verify check has not passed for this PR");
}

export async function hasReleaseApproval(
  api: GithubApi,
  path: string,
  taskId: string,
  head: string,
) {
  const latest = (await listGithub(api, `${path}/reviews`))
    .reverse()
    .find(
      (review) =>
        asRecord(review["user"])?.["login"] === "github-actions[bot]" &&
        (review["state"] === "APPROVED" ||
          review["state"] === "DISMISSED" ||
          review["state"] === "CHANGES_REQUESTED"),
    );
  return (
    latest?.["state"] === "APPROVED" &&
    latest["commit_id"] === head &&
    typeof latest["body"] === "string" &&
    latest["body"].split("\n", 1)[0] === qaApprovalMarker(taskId, head)
  );
}

function qaApprovalMarker(taskId: string, head: string) {
  return `AI-DFlow QA acceptance for ${taskId} at ${head}`;
}

export async function approveQaCommit(
  api: GithubApi,
  path: string,
  taskId: string,
  head: string,
  evidence: string,
) {
  if (await hasReleaseApproval(api, path, taskId, head)) return;
  const review = record(
    await api(`${path}/reviews`, "POST", {
      event: "APPROVE",
      commit_id: head,
      body: `${qaApprovalMarker(taskId, head)}\n\nAll approved acceptance criteria passed. [QA workflow](${evidence}).`,
    }),
  );
  if (
    review["state"] !== "APPROVED" ||
    review["commit_id"] !== head ||
    asRecord(review["user"])?.["login"] !== "github-actions[bot]"
  )
    throw new Error(
      "GitHub did not confirm the QA approval for the tested commit",
    );
}

export async function markReady(api: GithubApi, node: string) {
  const result = record(
    await api("graphql", "POST", {
      query:
        "mutation Ready($id: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $id}) { pullRequest { isDraft } } }",
      variables: { id: node },
    }),
  );
  const mutation = asRecord(
    asRecord(result["data"])?.["markPullRequestReadyForReview"],
  );
  if (asRecord(mutation?.["pullRequest"])?.["isDraft"] === false) return;

  const errors = result["errors"];
  const error = Array.isArray(errors) ? asRecord(errors[0]) : null;
  const type = error?.["type"];
  const detail =
    typeof type === "string" && /^[A-Z_]+$/.test(type) ? ` (${type})` : "";
  throw new Error(
    `GitHub did not mark the pull request ready for review${detail}`,
  );
}

export async function tagRelease(
  api: GithubApi,
  repository: string,
  merge: string,
) {
  const tag = `refs/tags/game-${merge}`;
  const refs = `repos/${repository}/git`;
  const existing = (
    await listGithub(api, `${refs}/matching-refs/tags/game-${merge}`)
  ).find((ref) => ref["ref"] === tag);
  if (existing) {
    if (sha(record(existing["object"])["sha"]) !== merge)
      throw new Error("The release tag already points to a different commit");
    return;
  }
  await api(`${refs}/refs`, "POST", { ref: tag, sha: merge });
}
