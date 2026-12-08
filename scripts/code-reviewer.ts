import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  isTaskId,
  parseTrackedChangeRequest,
} from "@ai-dflow/contracts/change-request";
import { parseAgentOutput } from "@ai-dflow/contracts/agents";
import { assertApprovedPatch } from "@ai-dflow/workflow/delivery";
import { runAgent } from "../agents/src/runner.ts";
import { createResponsesDeliveryAdapter } from "../agents/src/responses-delivery.ts";
import { configuredResponsesProvider } from "../agents/src/responses-provider.ts";
import {
  claimCodeReview,
  finishCodeReview,
  ownsCodeReview,
  type ReviewTarget,
} from "../dashboard/src/services/code-review-service.ts";
import { readDeveloperTask } from "../dashboard/src/services/developer-run-service.ts";
import { git } from "./developer/candidate.ts";
import {
  github,
  record,
  setting,
  sha,
  verifyPull,
  type GithubApi,
} from "./developer/github.ts";
import { readChanges } from "./git-changes.ts";
import { changedLines } from "./reviewer/diff.ts";
import {
  findPublishedReview,
  publishReview,
  type CodeReview,
} from "./reviewer/review.ts";

const repository = setting("GITHUB_REPOSITORY").toLowerCase();
const run = `${setting("GITHUB_RUN_ID")}.${setting("GITHUB_RUN_ATTEMPT")}`;
const taskId = setting("REVIEW_TASK_ID");
const head = sha(setting("REVIEW_HEAD"));
const artifact = join(setting("RUNNER_TEMP"), "code-review", "result.json");

if (
  !isTaskId(taskId) ||
  !/^[a-z0-9][a-z0-9.-]*\/[a-z0-9][a-z0-9_.-]*$/.test(repository) ||
  !/^\d+\.\d+$/.test(run) ||
  setting("GITHUB_REF") !== "refs/heads/main"
) {
  throw new Error(
    "Code review requires a published task and a workflow from main",
  );
}

async function activeReview() {
  const active = await readDeveloperTask(repository);
  const approval = parseTrackedChangeRequest(active?.approval);
  if (
    !active?.pr ||
    active.stage !== "Review" ||
    active.head !== head ||
    approval?.taskId !== taskId ||
    approval.request.repository !== repository
  )
    return null;

  return { target: { taskId, head, pr: active.pr }, approval };
}

async function readPull(api: GithubApi, target: ReviewTarget) {
  const path = `repos/${repository}/pulls/${target.pr}`;
  const pull = record(await api(path));
  if (
    verifyPull(pull, repository, `agent/${target.taskId}`, "main") !==
    target.head
  ) {
    throw new Error("The pull request head changed before review");
  }
  return { path, base: sha(record(pull["base"])["sha"]) };
}

async function markFailed(target: ReviewTarget, claimRun = run) {
  await finishCodeReview(target, claimRun, "failed", null).catch(() => false);
}

async function prepare() {
  const active = await activeReview();
  if (!active || !(await claimCodeReview(active.target, run))) return;
  const { approval, target } = active;
  try {
    const api = github(setting("GH_TOKEN"));
    const pull = await readPull(api, target);
    const existing = await findPublishedReview(api, pull.path, target);
    if (existing) {
      if (
        !(await finishCodeReview(target, run, existing.verdict, existing.id))
      ) {
        throw new Error("The existing GitHub review could not be recorded");
      }
      return;
    }
    const changes = readChanges(pull.base, head);
    assertApprovedPatch(approval.request, approval, changes);
    const diffArgs = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames"];
    const range = `${pull.base}...${head}`;
    const diff = git([...diffArgs, range, "--"]);
    if (diff.length > 120_000)
      throw new Error("The published diff exceeds the supported review size");
    const reviewLines = new Map(
      changes.map(({ path }) => [
        path,
        changedLines(git([...diffArgs, "--unified=0", range, "--", path])),
      ]),
    );
    const result = await runAgent(
      "reviewer",
      { task: approval.request, approval, head },
      createResponsesDeliveryAdapter(configuredResponsesProvider(process.env)),
      { readCandidateDiff: () => diff, reviewLines },
    );
    if (result.status !== "completed")
      throw new Error("Code review did not complete");
    await mkdir(dirname(artifact), { recursive: true });
    await writeFile(
      artifact,
      JSON.stringify({ run, target, review: result.output }),
      { mode: 0o600 },
    );
    await appendFile(setting("GITHUB_OUTPUT"), "ready=true\n");
  } catch (error) {
    await markFailed(target);
    throw error;
  }
}

async function publish() {
  const active = await activeReview();
  if (!active) return;
  const { target } = active;
  const payload = record(JSON.parse(await readFile(artifact, "utf8")));
  const claimRun = payload["run"];
  const savedTarget = record(payload["target"]);
  if (
    typeof claimRun !== "string" ||
    !/^\d+\.\d+$/.test(claimRun) ||
    claimRun.split(".")[0] !== run.split(".")[0] ||
    savedTarget["taskId"] !== taskId ||
    savedTarget["head"] !== head ||
    savedTarget["pr"] !== target.pr
  ) {
    throw new Error(
      "Review artifact does not match the current workflow, task, and commit",
    );
  }
  if (!(await ownsCodeReview(target, claimRun))) return;
  try {
    const review: CodeReview = parseAgentOutput.reviewer(payload["review"]);
    const api = github(setting("GH_TOKEN"));
    const pull = await readPull(api, target);
    const posted = await publishReview(api, pull.path, target, review);
    await readPull(api, target);
    if (
      !(await finishCodeReview(target, claimRun, posted.verdict, posted.id))
    ) {
      throw new Error(
        "The GitHub review could not be recorded on the active commit",
      );
    }
  } catch (error) {
    await markFailed(target, claimRun);
    throw error;
  }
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
