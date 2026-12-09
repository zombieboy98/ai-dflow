import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAgentOutput, type FileEdit } from "@ai-dflow/contracts/agents";
import {
  parseTrackedChangeRequest,
  type TrackedChangeRequest,
} from "@ai-dflow/contracts/change-request";
import { assertApprovedPatch } from "@ai-dflow/workflow/delivery";
import { readChanges } from "../git-changes.ts";
import { number, record, sha, string } from "./github.ts";

export type CandidateInput = Readonly<{
  approval: TrackedChangeRequest;
  base: string;
  parent: string;
  createdAt: string;
  runId: string;
  pr: number | null;
  reviewId: string | null;
  recoveryHead?: string;
  edits: readonly FileEdit[];
}>;

export function git(
  args: string[],
  cwd?: string,
  env?: NodeJS.ProcessEnv,
  input?: string,
) {
  return execFileSync("git", args, {
    cwd,
    env: { ...process.env, ...env, GIT_LITERAL_PATHSPECS: "1" },
    encoding: "utf8",
    input,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 2_000_000,
  });
}

export function candidateCommit(candidate: CandidateInput, cwd?: string) {
  const { approval, base, parent, createdAt, edits } = candidate;
  const allowed = new Set(approval.scope?.writableFiles);
  if (edits.some(({ path }) => !allowed.has(path))) {
    throw new Error("Candidate contains a file outside the approved task");
  }
  const scratch = mkdtempSync(join(tmpdir(), "developer-index-"));
  const env = {
    GIT_INDEX_FILE: join(scratch, "index"),
    GIT_AUTHOR_NAME: "AI-DFlow Developer",
    GIT_AUTHOR_EMAIL: "ai-dflow-developer@users.noreply.github.com",
    GIT_COMMITTER_NAME: "AI-DFlow Developer",
    GIT_COMMITTER_EMAIL: "ai-dflow-developer@users.noreply.github.com",
    GIT_AUTHOR_DATE: createdAt,
    GIT_COMMITTER_DATE: createdAt,
  };
  try {
    git(["read-tree", parent], cwd, env);
    for (const { path, content } of edits) {
      const entry = git(["ls-tree", "-z", parent, "--", path], cwd);
      if (entry && !/^100(?:644|755) blob /.test(entry)) {
        throw new Error("Developer edits require regular files");
      }
      if (content === null) {
        git(["update-index", "--force-remove", "--", path], cwd, env);
      } else {
        const mode = entry ? entry.slice(0, 6) : "100644";
        const blob = git(
          ["hash-object", "-w", "--stdin"],
          cwd,
          env,
          content,
        ).trim();
        git(
          ["update-index", "--add", "--cacheinfo", mode, blob, path],
          cwd,
          env,
        );
      }
    }
    const tree = git(["write-tree"], cwd, env).trim();
    const head = sha(
      git(
        [
          "-c",
          "commit.gpgsign=false",
          "commit-tree",
          tree,
          "-p",
          parent,
          "-m",
          `Implement approved task ${approval.taskId}`,
        ],
        cwd,
        env,
      ).trim(),
    );
    assertApprovedPatch(
      approval.request,
      approval,
      readChanges(parent, head, cwd),
    );
    assertApprovedPatch(
      approval.request,
      approval,
      readChanges(base, head, cwd),
    );
    return head;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function parseCandidate(value: unknown) {
  const data = record(value);
  const approval = parseTrackedChangeRequest(data["approval"]);
  const createdAt = string(data["createdAt"]);
  const runId = string(data["runId"]);
  const reviewId = data["reviewId"] === null ? null : string(data["reviewId"]);
  const recoveryHead =
    data["recoveryHead"] === undefined ? undefined : sha(data["recoveryHead"]);
  const pr = data["pr"] === null ? null : number(data["pr"]);
  if (
    !approval ||
    !/^\d+$/.test(runId) ||
    (reviewId !== null && !/^\d+$/.test(reviewId)) ||
    new Date(createdAt).toISOString() !== createdAt ||
    (reviewId === null) !== (pr === null) ||
    (recoveryHead !== undefined && pr !== null)
  ) {
    throw new Error("Invalid developer candidate manifest");
  }
  const base = sha(data["base"]);
  const parent = sha(data["parent"]);
  if (pr === null && base !== parent)
    throw new Error("New tasks must start at the default branch head");
  return {
    approval,
    createdAt,
    runId,
    reviewId,
    ...(recoveryHead ? { recoveryHead } : {}),
    pr,
    base,
    parent,
    head: sha(data["head"]),
    ...parseAgentOutput.developer({ edits: data["edits"] }),
  };
}
