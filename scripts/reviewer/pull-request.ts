import { isTaskId } from "@ai-dflow/contracts/change-request";
import {
  listGithub,
  record,
  sha,
  string,
  type GithubApi,
} from "../developer/github.ts";
import { changedLines } from "./diff.ts";

export async function readReviewablePull(
  api: GithubApi,
  repository: string,
  pr: number,
  expectedHead: string,
) {
  const path = `repos/${repository}/pulls/${pr}`;
  const pull = record(await api(path));
  const base = record(pull["base"]);
  const head = record(pull["head"]);
  if (
    pull["state"] !== "open" ||
    base["ref"] !== "main" ||
    string(record(base["repo"])["full_name"]).toLowerCase() !== repository ||
    sha(head["sha"]) !== expectedHead
  )
    return null;

  const headRef = string(head["ref"]);
  if (
    headRef.startsWith("agent/") &&
    isTaskId(headRef.slice(6)) &&
    string(record(head["repo"])["full_name"]).toLowerCase() === repository
  )
    return null;

  const changedFiles = pull["changed_files"];
  if (
    typeof changedFiles !== "number" ||
    !Number.isSafeInteger(changedFiles) ||
    changedFiles < 0
  )
    throw new Error("Expected a valid count of changed PR files");

  return {
    path,
    base: sha(base["sha"]),
    title: string(pull["title"]).slice(0, 500),
    description:
      typeof pull["body"] === "string" ? pull["body"].slice(0, 8000) : "",
    changedFiles,
  };
}

export async function readPullDiff(
  api: GithubApi,
  path: string,
  changedFiles: number,
) {
  const files = await listGithub(api, `${path}/files`);
  if (files.length !== changedFiles || files.length === 0)
    throw new Error("GitHub returned an incomplete pull request file list");

  const lines = new Map<string, ReadonlySet<number>>();
  const patches = [];
  let size = 0;
  for (const file of files) {
    const filename = string(file["filename"]);
    const patch = file["patch"];
    if (typeof patch !== "string")
      throw new Error("A pull request file has no reviewable patch");
    const additions = patch.match(/^\+/gm)?.length ?? 0;
    const deletions = patch.match(/^-/gm)?.length ?? 0;
    if (additions !== file["additions"] || deletions !== file["deletions"])
      throw new Error("GitHub returned a truncated pull request patch");
    const entry = JSON.stringify({
      path: filename,
      previousPath: file["previous_filename"],
      status: file["status"],
      patch,
    });
    size += entry.length;
    if (size > 120_000)
      throw new Error(
        "The pull request diff exceeds the supported review size",
      );
    patches.push(entry);
    lines.set(filename, changedLines(patch));
  }
  return { diff: patches.join("\n"), lines };
}
