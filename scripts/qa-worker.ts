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
import { acceptancePlan } from "../qa/acceptance-plan.ts";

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

async function reviewedTask() {
  const active = await readDeveloperTask(repository);
  const approval = parseTrackedChangeRequest(active?.approval);
  if (!active?.pr || approval?.taskId !== taskId || active.head !== head)
    return null;
  const api = github(setting("GH_TOKEN"));
  const pull = record(await api(`repos/${repository}/pulls/${active.pr}`));
  return verifyPull(pull, repository, `agent/${taskId}`, "main") === head
    ? approval
    : null;
}

function requiredCriteria(
  approval: NonNullable<Awaited<ReturnType<typeof reviewedTask>>>,
) {
  return [
    ...new Set([
      ...approval.request.criteria,
      ...(approval.scope?.criteria ?? []),
    ]),
  ];
}

function readReport(name: string) {
  return readFile(join(setting("RUNNER_TEMP"), "hosted-qa", name), "utf8")
    .then((contents): unknown => JSON.parse(contents))
    .catch(() => null);
}

switch (process.argv[2]) {
  case "claim": {
    const approval = await reviewedTask();
    if (!approval || !(await claimQaSmoke(target))) break;
    const criteria = requiredCriteria(approval);
    const hasChecks = acceptancePlan(criteria).some(
      ({ check }) => check !== null,
    );
    await appendFile(
      setting("GITHUB_OUTPUT"),
      `claimed=true\nacceptance=${hasChecks}\ncriteria=${JSON.stringify(criteria)}\n`,
    );
    break;
  }
  case "finish": {
    const approval = await reviewedTask().catch(() => null);
    let result: SmokeResult = { outcome: "infrastructure-error" };
    let acceptance: "passed" | "pending" | "failed" | null = null;
    if (approval) {
      result = parseSmokeReport(
        await readReport("report.json"),
        setting("QA_SMOKE_RESULT"),
      );
      if (result.outcome === "passed") {
        const plan = acceptancePlan(requiredCriteria(approval));
        const automated = plan.filter(({ check }) => check !== null);
        if (automated.length) {
          result = parseSmokeReport(
            await readReport("acceptance.json"),
            setting("QA_ACCEPTANCE_RESULT"),
            automated.length,
          );
        }
        acceptance =
          result.outcome !== "passed"
            ? "failed"
            : automated.length > 0 && automated.length === plan.length
              ? "passed"
              : "pending";
      }
    }
    const finished = await finishQaSmoke(
      target,
      result,
      process.env["QA_ARTIFACT_ID"] || null,
      acceptance,
    );
    if (!finished) throw new Error("QA no longer owns the reviewed commit");
    if (result.outcome !== "passed")
      throw new Error("The required QA browser checks did not pass");
    if (approval && acceptance === "pending") {
      for (const { criterion, check } of acceptancePlan(
        requiredCriteria(approval),
      )) {
        if (!check)
          console.log(JSON.stringify({ uncoveredCriterion: criterion }));
      }
    }
    if (acceptance === "passed")
      await appendFile(setting("GITHUB_OUTPUT"), "accepted=true\n");
    break;
  }
  default:
    throw new Error("Expected claim or finish");
}
