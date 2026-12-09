import { requestInstallationToken } from "../../dashboard/src/services/github-app.ts";
import { asRecord } from "@ai-dflow/contracts/change-request";
import type { DeveloperReview } from "../../agents/src/runner.ts";

export function record(value: unknown): Record<string, unknown> {
  const result = asRecord(value);
  if (!result) throw new Error("Expected a GitHub or candidate object");
  return result;
}

export function string(value: unknown): string {
  if (typeof value !== "string" || !value.trim())
    throw new Error("Expected a nonempty string");
  return value;
}

export function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
    throw new Error("Expected a positive GitHub identifier");
  return value;
}

export function sha(value: unknown): string {
  const candidate = string(value);
  if (!/^[a-f0-9]{40}$/.test(candidate))
    throw new Error("Expected a Git commit SHA");
  return candidate;
}

export function setting(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name} to run the Developer workflow`);
  return value;
}

export function github(token: string) {
  return async (
    path: string,
    method = "GET",
    body?: object,
  ): Promise<unknown> => {
    const reply = await fetch(new URL("https://api.github.com/" + path), {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!reply.ok)
      throw new Error(`GitHub ${method} failed with HTTP ${reply.status}`);
    const value: unknown = await reply.json();
    return value;
  };
}

export type GithubApi = ReturnType<typeof github>;

export async function listGithub(
  api: GithubApi,
  path: string,
): Promise<Record<string, unknown>[]> {
  const values: Record<string, unknown>[] = [];
  const separator = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= 10; page++) {
    const result = await api(`${path}${separator}per_page=100&page=${page}`);
    if (!Array.isArray(result)) throw new Error("Expected a GitHub list");
    values.push(...(result as unknown[]).map(record));
    if (result.length < 100) return values;
  }
  throw new Error("GitHub returned too many results for the scoped operation");
}

export function installationToken(
  repository: string,
  permissions: Readonly<Record<string, "read" | "write">> = {
    contents: "write",
    pull_requests: "write",
  },
) {
  return requestInstallationToken(
    repository,
    {
      appId: setting("DEV_DISPATCH_APP_ID"),
      installationId: setting("DEV_DISPATCH_INSTALLATION_ID"),
      privateKey: setting("DEV_DISPATCH_PRIVATE_KEY"),
    },
    permissions,
  );
}

export function verifyPull(
  pull: Record<string, unknown>,
  repository: string,
  branch: string,
  base: string,
) {
  const head = record(pull["head"]);
  const target = record(pull["base"]);
  if (
    pull["state"] !== "open" ||
    head["ref"] !== branch ||
    target["ref"] !== base ||
    string(record(head["repo"])["full_name"]).toLowerCase() !== repository ||
    string(record(target["repo"])["full_name"]).toLowerCase() !== repository
  ) {
    throw new Error(
      "The linked pull request is outside the approved repository or branch",
    );
  }
  return sha(head["sha"]);
}

export async function readEngineerReview(
  api: GithubApi,
  pullPath: string,
  reviewId: string,
  head: string,
  engineers: ReadonlySet<string>,
): Promise<DeveloperReview> {
  const reviews = await listGithub(api, `${pullPath}/reviews`);
  const requested = reviews.find((review) => review["id"] === Number(reviewId));
  const reviewer = record(requested?.["user"]);
  const login = string(reviewer["login"]).toLowerCase();
  const latest = reviews
    .slice()
    .reverse()
    .find(
      (review) =>
        (review["state"] === "CHANGES_REQUESTED" ||
          review["state"] === "APPROVED" ||
          review["state"] === "DISMISSED") &&
        asRecord(review["user"])?.["login"] === reviewer["login"],
    );
  if (
    reviewer["type"] !== "User" ||
    !engineers.has(login) ||
    !requested ||
    latest !== requested ||
    requested["state"] !== "CHANGES_REQUESTED" ||
    requested["commit_id"] !== head
  ) {
    throw new Error(
      "Review fixes require an authorized engineer’s current changes-requested review",
    );
  }
  const notes = await listGithub(
    api,
    `${pullPath}/reviews/${reviewId}/comments`,
  );
  const summary =
    typeof requested["body"] === "string" ? requested["body"].trim() : "";
  const comments = notes.map((note) => ({
    path: string(note["path"]),
    body: string(note["body"]),
  }));
  if (
    (!summary && !comments.length) ||
    summary.length + JSON.stringify(comments).length > 15000
  ) {
    throw new Error(
      "Provide actionable review feedback within the supported size",
    );
  }
  return { head, summary, comments };
}
