import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseTrackedChangeRequest } from "@ai-dflow/contracts/change-request";
import { assertApprovedTask } from "@ai-dflow/workflow/delivery";
import { runAgent } from "../agents/src/runner.ts";
import { createResponsesDeliveryAdapter } from "../agents/src/responses-delivery.ts";
import { configuredResponsesProvider } from "../agents/src/responses-provider.ts";
import {
  claimDeveloperRun,
  finishDeveloperRun,
  pinDeveloperCandidate,
  readDeveloperTask,
  releaseDeveloperRun,
} from "../dashboard/src/services/developer-run-service.ts";
import { pendingDeliveryRecovery } from "../dashboard/src/services/release-service.ts";
import {
  candidateCommit,
  git,
  parseCandidate,
  type CandidateInput,
} from "./developer/candidate.ts";
import {
  github,
  installationToken,
  listGithub,
  number,
  readEngineerReview,
  record,
  setting,
  sha,
  verifyPull,
  type GithubApi,
} from "./developer/github.ts";

const repository = setting("GITHUB_REPOSITORY").toLowerCase();
const runId = setting("GITHUB_RUN_ID");
const candidateFile = join(
  setting("RUNNER_TEMP"),
  "developer-candidate",
  "candidate.json",
);
const baseBranch = "main";

if (
  !/^[a-z0-9][a-z0-9.-]*\/[a-z0-9][a-z0-9_.-]*$/.test(repository) ||
  !/^\d+$/.test(runId) ||
  setting("GITHUB_REF") !== `refs/heads/${baseBranch}`
) {
  throw new Error(
    "The Developer workflow must run from main in the configured repository",
  );
}

function branchFor(taskId: string) {
  return `agent/${taskId}`;
}

function pullPath(pr: number) {
  return `repos/${repository}/pulls/${pr}`;
}

function engineers() {
  return new Set(
    setting("ENGINEER_LOGINS")
      .toLowerCase()
      .split(",")
      .map((login) => login.trim()),
  );
}

async function activeTask() {
  const active = await readDeveloperTask(repository);
  const approval = parseTrackedChangeRequest(active?.approval);
  if (!active || !approval || approval.request.repository !== repository) {
    throw new Error("There is no active approved task for this repository");
  }
  assertApprovedTask(approval.request, approval);
  return { ...active, approval };
}

async function branchHead(api: GithubApi, branch: string) {
  const [ref] = (
    await listGithub(
      api,
      `repos/${repository}/git/matching-refs/heads/${branch}`,
    )
  ).filter((entry) => entry["ref"] === `refs/heads/${branch}`);
  return ref ? sha(record(ref["object"])["sha"]) : null;
}

function readGameFile(path: string, head: string) {
  const entry = git(["ls-tree", "-z", head, "--", path]);
  if (!entry) return "";
  if (!/^100(?:644|755) blob /.test(entry))
    throw new Error("The approved file is not a regular Git blob");
  return git(["show", `${head}:${path}`]);
}

async function prepare() {
  const reviewId = process.env["DEV_REVIEW_ID"]?.trim() || null;
  if (reviewId !== null && !/^\d+$/.test(reviewId))
    throw new Error("Use the numeric ID of an engineer review");
  const { approval, pr, head } = await activeTask();
  const requestedTask = process.env["DEV_TASK_ID"]?.trim();
  if (requestedTask && requestedTask !== approval.taskId) {
    throw new Error("The dispatched task is no longer active");
  }
  const api = github(setting("GH_TOKEN"));
  const base = sha(await branchHead(api, baseBranch));
  const recovery =
    reviewId === null
      ? await pendingDeliveryRecovery(approval.taskId, repository)
      : null;
  let parent = base;
  let review = recovery
    ? {
        head: base,
        summary: `${recovery.summary}\nEvidence: ${recovery.evidence}`,
        comments: [] as readonly { path: string; body: string }[],
      }
    : undefined;
  if (reviewId !== null) {
    if (!pr || !head)
      throw new Error("Review fixes require a linked pull request");
    const path = pullPath(pr);
    parent = verifyPull(
      record(await api(path)),
      repository,
      branchFor(approval.taskId),
      baseBranch,
    );
    if (parent !== head)
      throw new Error(
        "The pull request commit no longer matches the active task",
      );
    review = await readEngineerReview(api, path, reviewId, parent, engineers());
    if (
      review.comments.some(
        (comment) => !approval.scope?.writableFiles.includes(comment.path),
      )
    ) {
      throw new Error(
        "Review feedback includes a file outside the approved task",
      );
    }
  }
  if (
    !(await claimDeveloperRun(
      approval.taskId,
      runId,
      reviewId,
      reviewId === null ? null : (review?.head ?? null),
    ))
  ) {
    throw new Error(
      "The active task is already claimed or is awaiting a different action",
    );
  }
  try {
    const adapter = createResponsesDeliveryAdapter(
      configuredResponsesProvider(process.env),
    );
    const result = await runAgent(
      "developer",
      {
        task: approval.request,
        approval,
        head: parent,
        ...(review ? { review } : {}),
      },
      adapter,
      { readGameFile },
    );
    if (result.status !== "completed") throw new Error(result.reply);
    const candidate: CandidateInput = {
      approval,
      base,
      parent,
      createdAt: new Date().toISOString(),
      runId,
      pr: reviewId === null ? null : pr,
      reviewId,
      ...(recovery ? { recoveryHead: recovery.head } : {}),
      edits: result.output.edits,
    };
    const candidateHead = candidateCommit(candidate);
    await mkdir(dirname(candidateFile), { recursive: true });
    await writeFile(
      candidateFile,
      JSON.stringify({ ...candidate, head: candidateHead }),
      { mode: 0o600 },
    );
  } catch (error) {
    await releaseDeveloperRun(approval.taskId, runId);
    throw error;
  }
}

async function loadCandidate() {
  const value: unknown = JSON.parse(await readFile(candidateFile, "utf8"));
  const candidate = parseCandidate(value);
  if (
    candidate.runId !== runId ||
    candidate.approval.request.repository !== repository
  ) {
    throw new Error(
      "Candidate belongs to a different workflow run or repository",
    );
  }
  return candidate;
}

function verifyCandidate(candidate: Awaited<ReturnType<typeof loadCandidate>>) {
  if (candidateCommit(candidate) !== candidate.head)
    throw new Error("Candidate hash failed verification");
}

function pushCandidate(
  token: string,
  branch: string,
  head: string,
  previous: string | null,
) {
  const ref = `refs/heads/${branch}`;
  try {
    git(
      [
        "-c",
        "core.hooksPath=/dev/null",
        "push",
        `--force-with-lease=${ref}:${previous ?? ""}`,
        `https://github.com/${repository}.git`,
        `${head}:${ref}`,
      ],
      undefined,
      {
        GIT_TERMINAL_PROMPT: "0",
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
        GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
      },
    );
  } catch {
    throw new Error(
      "GitHub refused the scoped candidate push. Check the installation access and branch head.",
    );
  }
}

async function openOrFindDraft(
  api: GithubApi,
  branch: string,
  candidate: Awaited<ReturnType<typeof loadCandidate>>,
) {
  const [owner] = repository.split("/");
  const query = new URLSearchParams({
    state: "open",
    head: `${owner}:${branch}`,
    base: baseBranch,
  });
  const endpoint = `repos/${repository}/pulls`;
  const pulls = await listGithub(api, `${endpoint}?${query}`);
  if (pulls.length > 1)
    throw new Error("Multiple pull requests match the worker branch");
  const pull =
    pulls[0] ??
    record(
      await api(endpoint, "POST", {
        title: candidate.approval.request.title
          .replace(/[\r\n]+/g, " ")
          .slice(0, 200),
        body: `Implements approved change request \`${candidate.approval.taskId}\`.\n\n[GitHub Actions validation](https://github.com/${repository}/actions/runs/${runId})`,
        base: baseBranch,
        head: branch,
        draft: true,
      }),
    );
  if (pull["draft"] !== true && !candidate.recoveryHead)
    throw new Error("New developer work requires a draft pull request");
  return pull;
}

async function publish(candidate: Awaited<ReturnType<typeof loadCandidate>>) {
  verifyCandidate(candidate);
  const active = await activeTask();
  if (JSON.stringify(active.approval) !== JSON.stringify(candidate.approval)) {
    throw new Error("The approved task changed after validation");
  }
  if (active.stage === "Review" && active.head === candidate.head && active.pr)
    return;
  if (active.stage !== "Doing" || active.pr !== candidate.pr)
    throw new Error("The candidate no longer owns the active task state");
  const token = await installationToken(repository);
  const api = github(token);
  const branch = branchFor(candidate.approval.taskId);
  const remoteHead = await branchHead(api, branch);
  const recovery = candidate.recoveryHead
    ? await pendingDeliveryRecovery(candidate.approval.taskId, repository)
    : null;
  if (candidate.recoveryHead && recovery?.head !== candidate.recoveryHead)
    throw new Error("The delivery recovery no longer owns the task");
  const previous =
    candidate.pr === null
      ? remoteHead === null
        ? null
        : (candidate.recoveryHead ?? null)
      : candidate.parent;
  if (remoteHead !== candidate.head && remoteHead !== previous)
    throw new Error("The worker branch changed after preparation");

  if (candidate.pr !== null && candidate.reviewId !== null) {
    const path = pullPath(candidate.pr);
    const currentHead = verifyPull(
      record(await api(path)),
      repository,
      branch,
      baseBranch,
    );
    if (currentHead !== remoteHead || active.head !== candidate.parent)
      throw new Error("The linked pull request changed");
    await readEngineerReview(
      api,
      path,
      candidate.reviewId,
      candidate.parent,
      engineers(),
    );
  }
  if (
    remoteHead !== candidate.head &&
    (await branchHead(api, baseBranch)) !== candidate.base
  ) {
    throw new Error(
      "Main advanced after validation. Start a fresh Developer run.",
    );
  }
  if (
    !(await pinDeveloperCandidate(
      candidate.approval.taskId,
      runId,
      candidate.head,
    ))
  ) {
    throw new Error("The Developer claim expired or belongs to another run");
  }
  if (remoteHead !== candidate.head)
    pushCandidate(token, branch, candidate.head, previous);

  const pull =
    candidate.pr === null
      ? await openOrFindDraft(api, branch, candidate)
      : record(await api(pullPath(candidate.pr)));
  const pr = number(pull["number"]);
  if (verifyPull(pull, repository, branch, baseBranch) !== candidate.head) {
    throw new Error(
      "GitHub has not linked the validated head to the pull request",
    );
  }
  await api(`repos/${repository}/issues/${pr}/labels`, "POST", {
    labels: ["agent-authored"],
  });
  if (
    !(await finishDeveloperRun(
      candidate.approval.taskId,
      runId,
      candidate.head,
      pr,
    ))
  ) {
    throw new Error(
      "The draft pull request could not be recorded on the active task",
    );
  }
  console.log(`Developer candidate recorded on pull request #${pr}`);
}

async function main() {
  const command = process.argv[2];
  if (command === "prepare") return prepare();
  const candidate = await loadCandidate();
  switch (command) {
    case "validate":
      verifyCandidate(candidate);
      git([
        "-c",
        "core.hooksPath=/dev/null",
        "checkout",
        "--detach",
        candidate.head,
      ]);
      return;
    case "release":
      await releaseDeveloperRun(candidate.approval.taskId, runId);
      return;
    case "publish":
      try {
        await publish(candidate);
        const output = process.env["GITHUB_OUTPUT"];
        if (output)
          await appendFile(
            output,
            `task_id=${candidate.approval.taskId}\nhead=${candidate.head}\n`,
          );
      } catch (error) {
        await releaseDeveloperRun(candidate.approval.taskId, runId);
        throw error;
      }
      return;
    default:
      throw new Error("Expected prepare, validate, publish, or release");
  }
}

await main();
