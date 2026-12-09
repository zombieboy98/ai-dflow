import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  hasEngineerApproval,
  rejectedAgentPaths,
  requiresEngineerReview,
} from "../packages/workflow/src/policy.ts";
import { readChanges } from "./git-changes.ts";

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a GitHub object");
  }
  return Object.fromEntries(Object.entries(value));
}

function string(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Expected a non-empty GitHub string");
  }
  return value;
}

function list(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new Error("Expected a GitHub array");
  }
  return value;
}

function sha(value: unknown): string {
  const commit = string(value);
  if (!/^[a-f\d]{40}$/.test(commit)) {
    throw new Error("Expected a Git commit SHA");
  }
  return commit;
}

const repository = string(process.env["GITHUB_REPOSITORY"]);
const event = record(
  JSON.parse(
    readFileSync(string(process.env["GITHUB_EVENT_PATH"]), "utf8"),
  ) as unknown,
);
const requestedPr = process.env["POLICY_PR_NUMBER"];
const number = requestedPr
  ? Number(requestedPr)
  : record(event["pull_request"] ?? event["issue"])["number"];

if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1) {
  throw new Error("Expected a pull request number");
}

function api(path: string, args: string[] = []): unknown {
  return JSON.parse(
    execFileSync("gh", ["api", `repos/${repository}/${path}`, ...args], {
      encoding: "utf8",
    }),
  ) as unknown;
}

const pullPath = `pulls/${number}`;
const pull = record(api(pullPath));
const base = sha(record(pull["base"])["sha"]);
const head = sha(record(pull["head"])["sha"]);
if (process.env["POLICY_HEAD"] && head !== process.env["POLICY_HEAD"]) {
  throw new Error("The pull request no longer matches the release candidate");
}
const author = string(record(pull["user"])["login"]);
const labels = list(pull["labels"]).map((item) => string(record(item)["name"]));

function status(state: "pending" | "success" | "failure", description: string) {
  api(`statuses/${head}`, [
    "-f",
    `state=${state}`,
    "-f",
    "context=policy/change-scope",
    "-f",
    `description=${description}`,
    "-f",
    `target_url=https://github.com/${repository}/actions/runs/${string(process.env["GITHUB_RUN_ID"])}`,
  ]);
}

status("pending", "Checking change scope and engineer approval");

try {
  execFileSync("git", ["fetch", "--no-tags", "origin", base, head], {
    stdio: "inherit",
  });
  const changes = readChanges(base, head);
  const rejected = labels.includes("agent-authored")
    ? rejectedAgentPaths(changes)
    : [];

  if (rejected.length) {
    throw new Error(`Agent patch rejected: ${JSON.stringify(rejected)}`);
  }

  if (
    labels.includes("needs-engineer-review") ||
    requiresEngineerReview(changes.map(({ path }) => path))
  ) {
    const engineers = new Set(
      (process.env["ENGINEER_LOGINS"] ?? "")
        .toLowerCase()
        .split(/[\s,]+/)
        .filter(Boolean),
    );
    const reviews = list(
      api(`${pullPath}/reviews?per_page=100`, ["--paginate", "--slurp"]),
    )
      .flatMap(list)
      .map((item) => {
        const review = record(item);
        const user = record(review["user"]);
        return {
          reviewer: user["type"] === "User" ? string(user["login"]) : "",
          commit: string(review["commit_id"]),
          state: string(review["state"]),
        };
      });

    if (!hasEngineerApproval(reviews, engineers, author, head)) {
      throw new Error("This commit needs approval from a configured engineer.");
    }
  }

  if (sha(record(record(api(pullPath))["head"])["sha"]) !== head) {
    throw new Error("The pull request changed during verification.");
  }

  status("success", "Change scope and engineer approval passed");
} catch (error) {
  status(
    "failure",
    "Change scope or engineer approval failed. See workflow logs.",
  );
  throw error;
}
