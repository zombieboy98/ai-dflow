import type { FileEdit, QaEvidence } from "@ai-dflow/contracts/agents";
import {
  assertApprovedPatch,
  authorizeMerge,
  nextAfterQa,
  type TaskApproval,
} from "@ai-dflow/workflow/delivery";
import type {
  JSONReport,
  JSONReportSuite,
  JSONReportTest,
} from "@playwright/test/reporter";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createResponsesDeliveryAdapter } from "../agents/src/responses-delivery.ts";
import { configuredResponsesProvider } from "../agents/src/responses-provider.ts";
import { runAgent, type AgentAdapter } from "../agents/src/runner.ts";
import {
  firstUndoCandidate,
  gameEntry,
  parcelFailure,
  repairUndoCandidate,
  undoReproduction,
  undoTask,
} from "../qa/fixtures/undo.ts";
import { readChanges } from "./git-changes.ts";

const modelAdapter = process.argv.includes("--models")
  ? createResponsesDeliveryAdapter(configuredResponsesProvider(process.env))
  : null;
const root = resolve(import.meta.dirname, "..");
const reports = join(root, "test-results", "undo");
mkdirSync(reports, { recursive: true });
const runReports = mkdtempSync(join(reports, "run-"));
const candidate = mkdtempSync(join(tmpdir(), "ai-dflow-undo-"));
const candidateGame = join(candidate, "game");
const scratchEnv: NodeJS.ProcessEnv = {};
for (const key of [
  "PATH",
  "HOME",
  "TMPDIR",
  "TMP",
  "TEMP",
  "USERPROFILE",
  "SystemRoot",
  "LOCALAPPDATA",
  "PLAYWRIGHT_BROWSERS_PATH",
  "PLAYWRIGHT_CHANNEL",
]) {
  if (process.env[key]) {
    scratchEnv[key] = process.env[key];
  }
}

const approval: TaskApproval = {
  request: undoTask,
  status: "ai-ready",
  engineerApproved: false,
  scope: {
    summary: undoTask.proposal,
    criteria: undoTask.criteria,
    writableFiles: [gameEntry],
  },
};

function git(args: string[]): string {
  return execFileSync("git", args, {
    cwd: candidate,
    encoding: "utf8",
    env: {
      ...scratchEnv,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
    },
  });
}

function snapshot(message: string): string {
  git(["add", "--", "game/index.html", "game/src"]);
  git([
    "-c",
    "user.name=Local demo",
    "-c",
    "user.email=local@example.invalid",
    "commit",
    "--no-verify",
    "-qm",
    message,
  ]);
  return git(["rev-parse", "HEAD"]).trim();
}

function runProcess(args: string[], extraEnv: NodeJS.ProcessEnv = {}) {
  return spawnSync("pnpm", args, {
    cwd: root,
    env: { ...scratchEnv, ...extraEnv },
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
}

function reportTests(suite: JSONReportSuite): JSONReportTest[] {
  return [
    ...suite.specs.flatMap((spec) => spec.tests),
    ...(suite.suites ?? []).flatMap(reportTests),
  ];
}

function reportOutcome(
  stdout: string,
  exitCode: number | null,
): QaEvidence["outcome"] {
  try {
    const report = JSON.parse(stdout) as JSONReport;
    const tests = report.suites.flatMap(reportTests);
    const projects = new Set(tests.map((item) => item.projectName));
    if (
      tests.length !== 2 ||
      !projects.has("desktop") ||
      !projects.has("mobile") ||
      report.errors.length
    ) {
      return "infrastructure-error";
    }
    if (
      exitCode === 0 &&
      tests.every(
        (item) =>
          item.status === "expected" && item.results[0]?.status === "passed",
      )
    ) {
      return "passed";
    }
    if (
      exitCode === 1 &&
      tests.every((item) => {
        const results = item.results;
        const error = results[0]?.errors[0];
        return (
          item.status === "unexpected" &&
          results.length === 1 &&
          results[0]?.status === "failed" &&
          results[0].errors.length === 1 &&
          error?.message.startsWith("Error: " + parcelFailure + "\n")
        );
      })
    ) {
      return "reproduced";
    }
  } catch {
    return "infrastructure-error";
  }
  return "infrastructure-error";
}

function testCandidate(head: string, name: string): QaEvidence {
  const directory = join(runReports, name);
  const build = join(candidate, "dist");
  mkdirSync(directory);
  const built = runProcess([
    "--dir",
    join(root, "game"),
    "exec",
    "vite",
    "build",
    candidateGame,
    "--outDir",
    build,
    "--emptyOutDir",
  ]);
  const buildLog = join(directory, "build.log");
  writeFileSync(
    buildLog,
    `${built.stdout}\n${built.stderr}\n${built.error?.message ?? ""}`,
  );
  if (built.status !== 0) {
    return {
      head,
      outcome: "infrastructure-error",
      report: buildLog,
      reproduction: "The candidate did not build.",
    };
  }

  const run = runProcess(
    [
      "exec",
      "playwright",
      "test",
      "--config",
      "qa/undo.config.ts",
      "--output",
      join(directory, "artifacts"),
      "--reporter",
      "json",
    ],
    { QA_UNDO_BUILD_DIR: build, QA_UNDO_HEAD: head },
  );
  const report = join(directory, "report.json");
  writeFileSync(report, run.stdout);
  writeFileSync(
    join(directory, "stderr.log"),
    `${run.stderr}\n${run.error?.message ?? ""}`,
  );
  const outcome = reportOutcome(run.stdout, run.status);
  if (outcome === "passed") {
    return { head, outcome: "passed", report };
  }
  return {
    head,
    outcome,
    report,
    reproduction:
      outcome === "reproduced"
        ? undoReproduction
        : "The expected undo assertion did not reproduce on both projects.",
  };
}

function publishLocally(
  base: string,
  edits: readonly FileEdit[],
  title: string,
): string {
  for (const { path, content } of edits) {
    if (path !== gameEntry || content === null) {
      throw new Error(
        "The undo fixture changes only its known game entry file",
      );
    }
    writeFileSync(join(candidate, path), content);
  }

  const head = snapshot(title);
  assertApprovedPatch(undoTask, approval, readChanges(base, head, candidate));
  return head;
}

const developer: AgentAdapter = async (request, invoke) => {
  const source = await invoke({ tool: "read-game-file", path: gameEntry });
  if (typeof source !== "string") {
    throw new Error("Expected game source");
  }
  return {
    edits: [
      {
        path: gameEntry,
        content: request.repair
          ? repairUndoCandidate(source)
          : firstUndoCandidate(source),
      },
    ],
  };
};

const qa: AgentAdapter = async (_request, invoke) => {
  await invoke({ tool: "observe-candidate" });
  return {
    testPlan: [
      undoReproduction,
      "Repeat with keyboard and touch, then verify that reset clears undo history.",
    ],
  };
};

const reviewer: AgentAdapter = async (_request, invoke) => {
  const diff = await invoke({ tool: "read-candidate-diff" });
  if (typeof diff !== "string" || !diff.includes("state = previous;")) {
    throw new Error("Fixture expects the full undo snapshot to be restored");
  }
  return { verdict: "approve", findings: [] };
};

function changedLines(diff: string): Set<number> {
  const lines = new Set<number>();
  let line = 0;
  for (const entry of diff.split("\n")) {
    const start = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(entry)?.[1];
    if (start) {
      line = Number(start);
    } else if (line > 0 && entry.startsWith("+")) {
      lines.add(line++);
    } else if (line > 0 && entry.startsWith(" ")) {
      line++;
    }
  }
  return lines;
}

try {
  mkdirSync(candidateGame);
  copyFileSync(
    join(root, "game/index.html"),
    join(candidateGame, "index.html"),
  );
  cpSync(join(root, "game/src"), join(candidateGame, "src"), {
    recursive: true,
  });
  symlinkSync(
    join(root, "game/node_modules"),
    join(candidateGame, "node_modules"),
    "junction",
  );

  git(["init", "-q"]);
  const base = snapshot("Baseline game");
  const start = { task: undoTask, approval, head: base };
  const tools = {
    readGameFile: (path: string, head: string) =>
      git(["show", `${head}:${path}`]),
    readCandidateDiff: (head: string) =>
      git(["diff", "--no-ext-diff", base, head, "--"]),
  };

  const first = await runAgent("developer", start, developer, tools);
  if (first.status !== "completed") {
    throw new Error(first.reply);
  }
  const firstHead = publishLocally(
    base,
    first.output.edits,
    "First undo candidate",
  );
  const failure = testCandidate(firstHead, "first");
  await runAgent("qa", { ...start, head: firstHead }, modelAdapter ?? qa, {
    observeCandidate: () => failure,
  });
  if (
    failure.outcome !== "reproduced" ||
    nextAfterQa(firstHead, failure, 0) !== "repair"
  ) {
    throw new Error(
      `Expected a reproducible parcel failure. See ${failure.report}`,
    );
  }
  console.log(`QA reproduced the missing parcel on ${firstHead.slice(0, 7)}.`);

  const repair = await runAgent(
    "developer",
    {
      ...start,
      head: firstHead,
      repair: { evidence: failure, priorAttempts: 0 },
    },
    modelAdapter ?? developer,
    tools,
  );
  if (repair.status !== "completed") {
    throw new Error(repair.reply);
  }
  const fixedHead = publishLocally(
    base,
    repair.output.edits,
    "Repair undo parcel restoration",
  );
  const passing = testCandidate(fixedHead, "repair");
  await runAgent("qa", { ...start, head: fixedHead }, modelAdapter ?? qa, {
    observeCandidate: () => passing,
  });
  const reviewedDiff = tools.readCandidateDiff(fixedHead);
  const review = await runAgent(
    "reviewer",
    { ...start, head: fixedHead },
    modelAdapter ?? reviewer,
    {
      readCandidateDiff: () => reviewedDiff,
      reviewLines: new Map([[gameEntry, changedLines(reviewedDiff)]]),
    },
  );
  if (review.status !== "completed") {
    throw new Error(review.reply);
  }
  const { expectedHead } = authorizeMerge({
    task: undoTask,
    head: fixedHead,
    approval,
    review: {
      ...review,
      verdict: review.output.verdict,
    },
    qa: passing,
    requiredChecksHead: passing.outcome === "passed" ? fixedHead : null,
  });
  console.log(`QA and review passed on ${expectedHead.slice(0, 7)}.`);
  console.log(`Local evidence: ${runReports}`);
} catch (error) {
  console.error(`Undo demo evidence: ${runReports}`);
  throw error;
} finally {
  rmSync(candidate, { recursive: true, force: true });
}
