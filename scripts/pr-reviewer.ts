import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseAgentOutput } from "@ai-dflow/contracts/agents";
import { reviewPullRequest } from "../agents/src/responses-delivery.ts";
import { configuredResponsesProvider } from "../agents/src/responses-provider.ts";
import { github, number, record, setting, sha } from "./developer/github.ts";
import { readPullDiff, readReviewablePull } from "./reviewer/pull-request.ts";
import { findPublishedReview, publishReview } from "./reviewer/review.ts";

const repository = setting("GITHUB_REPOSITORY").toLowerCase();
const pr = number(Number(setting("REVIEW_PR")));
const head = sha(setting("REVIEW_HEAD"));
const artifact = join(setting("RUNNER_TEMP"), "pull-request-review.json");
const target = { pr, head };
const api = github(setting("GH_TOKEN"));

async function prepare() {
  const pull = await readReviewablePull(api, repository, pr, head);
  if (!pull || (await findPublishedReview(api, pull.path, target))) return;

  const { diff, lines } = await readPullDiff(api, pull.path, pull.changedFiles);
  const current = await readReviewablePull(api, repository, pr, head);
  if (current?.base !== pull.base) return;

  const review = await reviewPullRequest(
    { title: pull.title, description: pull.description, head, diff },
    configuredResponsesProvider(process.env),
  );
  if (review.findings.some(({ path, line }) => !lines.get(path)?.has(line)))
    throw new Error("Review findings must refer to lines in the assigned diff");

  await writeFile(
    artifact,
    JSON.stringify({ pr, head, base: pull.base, review }),
    { mode: 0o600 },
  );
  await appendFile(setting("GITHUB_OUTPUT"), "ready=true\n");
}

async function publish() {
  const payload = record(JSON.parse(await readFile(artifact, "utf8")));
  if (payload["pr"] !== pr || payload["head"] !== head)
    throw new Error(
      "Review artifact does not match the current pull request and commit",
    );
  const base = sha(payload["base"]);
  const review = parseAgentOutput.reviewer(payload["review"]);
  const pull = await readReviewablePull(api, repository, pr, head);
  if (pull?.base !== base) return;
  await publishReview(api, pull.path, target, review);
}

switch (process.argv[2]) {
  case "prepare":
    await prepare();
    break;
  case "publish":
    await publish();
    break;
  default:
    throw new Error("Expected prepare or publish");
}
