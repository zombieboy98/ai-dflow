import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  isTaskId,
  parseTrackedChangeRequest,
} from "@ai-dflow/contracts/change-request";
import { readDeveloperTask } from "../dashboard/src/services/developer-run-service.ts";
import {
  claimQaSmoke,
  finishQaSmoke,
  type SmokeResult,
} from "../dashboard/src/services/qa-run-service.ts";
import {
  github,
  record,
  setting,
  sha,
  verifyPull,
} from "./developer/github.ts";
import { parseSmokeReport } from "./qa/smoke-report.ts";

const repository = setting("GITHUB_REPOSITORY").toLowerCase();
const taskId = setting("QA_TASK_ID");
const head = sha(setting("QA_HEAD"));
const run = `${setting("GITHUB_RUN_ID")}.${setting("GITHUB_RUN_ATTEMPT")}`;
const target = { taskId, head, repository, run };

if (
  !isTaskId(taskId) ||
  !/^\d+\.\d+$/.test(run) ||
  setting("GITHUB_REF") !== "refs/heads/main"
)
  throw new Error(
    "QA requires an approved delivery task and a workflow from main",
  );

async function matchesPull() {
  const active = await readDeveloperTask(repository);
  const approval = parseTrackedChangeRequest(active?.approval);
  if (!active?.pr || approval?.taskId !== taskId || active.head !== head)
    return false;
  const api = github(setting("GH_TOKEN"));
  const pull = record(await api(`repos/${repository}/pulls/${active.pr}`));
  return verifyPull(pull, repository, `agent/${taskId}`, "main") === head;
}

switch (process.argv[2]) {
  case "claim":
    if ((await matchesPull()) && (await claimQaSmoke(target)))
      await appendFile(setting("GITHUB_OUTPUT"), "claimed=true\n");
    break;
  case "finish": {
    const report = await readFile(
      join(setting("RUNNER_TEMP"), "hosted-qa", "report.json"),
      "utf8",
    )
      .then((contents): unknown => JSON.parse(contents))
      .catch(() => null);
    const result: SmokeResult = (await matchesPull().catch(() => false))
      ? parseSmokeReport(report, setting("QA_JOB_RESULT"))
      : { outcome: "infrastructure-error" };
    const finished = await finishQaSmoke(
      target,
      result,
      process.env["QA_ARTIFACT_ID"] || null,
    );
    if (!finished) throw new Error("QA no longer owns the reviewed commit");
    if (result.outcome !== "passed")
      throw new Error("The QA smoke checks did not pass");
    break;
  }
  default:
    throw new Error("Expected claim or finish");
}
