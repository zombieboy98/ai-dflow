import { appendFile } from "node:fs/promises";
import { isTaskId } from "@ai-dflow/contracts/change-request";
import { dispatchDeveloperTask } from "../dashboard/src/services/developer-dispatch.ts";
import {
  getReleaseTarget,
  queueDeliveryRecovery,
  recordReleaseStep,
  type RecoveryReason,
} from "../dashboard/src/services/release-service.ts";
import {
  github,
  installationToken,
  record,
  setting,
  sha,
  string,
} from "./developer/github.ts";
import {
  approveQaCommit,
  hasReleaseApproval,
  markReady,
  pullForRelease,
  releaseBase,
  requiredChecks,
  tagRelease,
} from "./release/github.ts";
import { productionOrigin, servesCommit } from "./release/site.ts";

const taskId = setting("RELEASE_TASK_ID");
const head = sha(setting("RELEASE_HEAD"));
const repository = setting("GITHUB_REPOSITORY").toLowerCase();
const run = `${setting("GITHUB_RUN_ID")}.${setting("GITHUB_RUN_ATTEMPT")}`;
const target = { taskId, head, repository };
if (
  !isTaskId(taskId) ||
  !/^\d+\.\d+$/.test(run) ||
  setting("GITHUB_REF") !== "refs/heads/main"
)
  throw new Error(
    "Release requires a reviewed delivery task and a workflow from main",
  );

async function recover(reason: RecoveryReason) {
  const diagnostic: unknown = JSON.parse(
    process.env["RELEASE_DIAGNOSTIC"] || "null",
  );
  if (
    !(await queueDeliveryRecovery(
      target,
      reason,
      run,
      typeof diagnostic === "string" ? diagnostic : null,
    ))
  )
    return;
  const result = await dispatchDeveloperTask(taskId);
  if (result !== "queued")
    throw new Error(
      "Developer recovery was saved. Retry Developer from the delivery flow.",
    );
}

async function verifyMergedTree(
  read: ReturnType<typeof github>,
  commit: string,
  expectedBase?: string,
) {
  const actual = record(
    await read(`repos/${repository}/git/commits/${commit}`),
  );
  const parents = actual["parents"];
  if (
    !Array.isArray(parents) ||
    parents.length !== 2 ||
    record(parents[1])["sha"] !== head
  )
    return false;
  const parent = sha(record(parents[0])["sha"]);
  if (expectedBase && parent !== expectedBase) return false;
  const [compared, reviewed] = await Promise.all([
    read(`repos/${repository}/compare/${parent}...${head}`),
    read(`repos/${repository}/git/commits/${head}`),
  ]);
  return (
    record(compared)["behind_by"] === 0 &&
    sha(record(actual["tree"])["sha"]) ===
      sha(record(record(reviewed)["tree"])["sha"])
  );
}

async function recordMerge(
  read: ReturnType<typeof github>,
  commit: string,
  expectedBase?: string,
) {
  const valid = await verifyMergedTree(read, commit, expectedBase);
  if (!(await recordReleaseStep(target, "merged", run, commit)))
    throw new Error(
      "GitHub merged the PR but the merge could not be recorded. Retry this workflow.",
    );
  if (!valid) {
    await recordReleaseStep(target, "build-failed", run, commit);
    await recover("build-failed");
    throw new Error(
      "The merge used a different base or head. Release is blocked.",
    );
  }
  await appendFile(setting("GITHUB_OUTPUT"), `merge=${commit}\n`);
}

async function approve() {
  const delivery = await getReleaseTarget(target);
  if (!delivery || delivery.stage !== "Testing") return;
  const api = github(setting("GH_TOKEN"));
  const pr = await pullForRelease(api, repository, delivery.pr, taskId, head);
  if (pr.pull["state"] !== "open") return;
  try {
    if (pr.pull["draft"] === true) {
      const author = github(
        await installationToken(repository, { pull_requests: "write" }),
      );
      await markReady(author, string(pr.pull["node_id"]));
    }
    const current = await pullForRelease(
      api,
      repository,
      delivery.pr,
      taskId,
      head,
    );
    if (current.pull["state"] !== "open" || current.pull["draft"] !== false)
      throw new Error(
        "The tested pull request must be open and ready for review before QA approval",
      );
    await approveQaCommit(
      api,
      current.path,
      taskId,
      head,
      `https://github.com/${repository}/actions/runs/${run.split(".")[0]}`,
    ).catch((error: unknown) => {
      if (error instanceof Error && error.message.includes("HTTP 403"))
        throw new Error(
          "GitHub denied QA sign-off. Check GitHub Actions pull request approvals in the repository settings.",
          { cause: error },
        );
      throw error;
    });
  } catch (error) {
    await recordReleaseStep(target, "merge-waiting-approval", run, null);
    throw error;
  }
  await appendFile(setting("GITHUB_OUTPUT"), "approved=true\n");
}

async function merge() {
  const delivery = await getReleaseTarget(target);
  if (!delivery || delivery.stage === "Released") return;
  const read = github(setting("GH_TOKEN"));
  const pr = await pullForRelease(read, repository, delivery.pr, taskId, head);
  if (pr.pull["merged"] === true) {
    if (
      !delivery.merge &&
      !(await hasReleaseApproval(read, pr.path, taskId, head))
    ) {
      await recordReleaseStep(target, "merge-waiting-approval", run, null);
      throw new Error(
        "The externally merged PR has no QA approval on this commit",
      );
    }
    const commit = sha(pr.pull["merge_commit_sha"]);
    await recordMerge(read, commit);
    return;
  }
  try {
    productionOrigin(setting("GAME_ORIGIN"));
    if (pr.pull["state"] !== "open")
      throw new Error("The reviewed pull request is closed");
    if (
      pr.pull["draft"] !== false ||
      !(await hasReleaseApproval(read, pr.path, taskId, head))
    ) {
      await recordReleaseStep(target, "merge-waiting-approval", run, null);
      console.log(
        "Waiting for QA to submit a GitHub approval on the current PR commit.",
      );
      return;
    }
    const base = await releaseBase(read, repository);
    const compared = record(
      await read(`repos/${repository}/compare/${base}...${head}`),
    );
    if (
      pr.pull["mergeable"] === false ||
      (typeof compared["behind_by"] === "number" && compared["behind_by"] > 0)
    ) {
      await recordReleaseStep(target, "merge-failed", run, null);
      await recover("merge-conflict");
      throw new Error(
        "Developer recovery is required to reconcile the change with main",
      );
    }
    if (pr.pull["mergeable"] !== true || compared["behind_by"] !== 0)
      throw new Error("GitHub has not confirmed mergeability against main");

    await requiredChecks(
      read,
      repository,
      head,
      pr.pull["merge_commit_sha"] ? sha(pr.pull["merge_commit_sha"]) : null,
      process.env["RELEASE_POLICY_HEAD"],
    );
    const current = await pullForRelease(
      read,
      repository,
      delivery.pr,
      taskId,
      head,
    );
    if (
      (await releaseBase(read, repository)) !== base ||
      current.pull["mergeable"] !== true ||
      current.pull["draft"] !== false ||
      !(await getReleaseTarget(target))
    )
      throw new Error(
        "The PR changed while checking merge requirements. Retry the merge.",
      );
    if (!(await hasReleaseApproval(read, current.path, taskId, head))) {
      await recordReleaseStep(target, "merge-waiting-approval", run, null);
      console.log(
        "Waiting for QA to submit a GitHub approval on the current PR commit.",
      );
      return;
    }
    const write = github(await installationToken(repository));
    const result = record(
      await write(`${pr.path}/merge`, "PUT", {
        sha: head,
        merge_method: "merge",
      }),
    );
    if (result["merged"] !== true)
      throw new Error(
        "GitHub did not merge the PR. Check required reviews and branch rules.",
      );
    await recordMerge(read, sha(result["sha"]), base);
  } catch (error) {
    await recordReleaseStep(target, "merge-failed", run, null);
    throw error;
  }
}

async function recordBuild(commit: string) {
  const outcome = setting("RELEASE_BUILD_RESULT");
  if (outcome === "success") {
    if (!(await recordReleaseStep(target, "built", run, commit)))
      throw new Error("The build does not belong to the current release");
    return;
  }
  await recordReleaseStep(target, "build-failed", run, commit);
  if (outcome === "failure") await recover("build-failed");
  throw new Error("Build verification failed");
}

async function recordProduction(commit: string) {
  const delivery = await getReleaseTarget(target);
  if (delivery?.stage === "Released" && delivery.merge === commit) return;
  if (!delivery?.build || delivery.merge !== commit)
    throw new Error("The release does not have a passing build");
  try {
    const site = productionOrigin(setting("GAME_ORIGIN"));
    if (!(await servesCommit(site, commit)))
      throw new Error("Production no longer serves the verified merged commit");
    if (setting("RELEASE_SMOKE_RESULT") !== "success") {
      if (
        setting("RELEASE_DEPLOYMENT_RESULT") === "success" &&
        setting("RELEASE_SMOKE_RESULT") === "failure"
      ) {
        await recordReleaseStep(target, "release-failed", run, commit);
        await recover("release-smoke-failed");
      }
      throw new Error("Production did not pass release verification");
    }
    await tagRelease(
      github(await installationToken(repository)),
      repository,
      commit,
    );
    if (!(await recordReleaseStep(target, "released", run, commit, site)))
      throw new Error(
        "The release could not be recorded. Retry this workflow.",
      );
  } catch (error) {
    await recordReleaseStep(target, "release-failed", run, commit);
    throw error;
  }
}

switch (process.argv[2]) {
  case "target": {
    const delivery = await getReleaseTarget(target);
    if (delivery?.stage === "Testing") {
      await appendFile(setting("GITHUB_OUTPUT"), `pr=${delivery.pr}\n`);
    }
    break;
  }
  case "policy-failed":
    await recordReleaseStep(target, "merge-failed", run, null);
    break;
  case "approve":
    await approve();
    break;
  case "merge":
    await merge();
    break;
  case "build":
    await recordBuild(sha(setting("RELEASE_MERGE_SHA")));
    break;
  case "production":
    await recordProduction(sha(setting("RELEASE_MERGE_SHA")));
    break;
  default:
    throw new Error(
      "Expected target, policy-failed, approve, merge, build, or production",
    );
}
