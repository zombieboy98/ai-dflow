import { asRecord } from "@ai-dflow/contracts/change-request";
import type { SmokeResult } from "../../dashboard/src/services/qa-run-service.ts";

function records(value: unknown) {
  return Array.isArray(value)
    ? value.map(asRecord).filter((item) => item !== null)
    : [];
}

function testsIn(suites: unknown): Readonly<Record<string, unknown>>[] {
  return records(suites).flatMap((suite) => [
    ...records(suite["specs"]).flatMap((spec) => records(spec["tests"])),
    ...testsIn(suite["suites"]),
  ]);
}

export function parseSmokeReport(
  value: unknown,
  jobResult: string,
  checksPerProject = 1,
): SmokeResult {
  const report = asRecord(value);
  const fallback = { outcome: "infrastructure-error" } as const;
  if (!report || !Array.isArray(report["errors"]) || report["errors"].length)
    return fallback;
  const tests = testsIn(report["suites"]);
  const projects = ["desktop", "mobile"] as const;
  const groups = projects.map((project) =>
    tests.filter((test) => test["projectName"] === project),
  );
  if (
    tests.length !== checksPerProject * 2 ||
    groups.some((group) => group.length !== checksPerProject)
  )
    return fallback;
  const results = tests.map((test) => records(test["results"]));
  if (results.some((items) => items.length !== 1)) return fallback;
  const outcomes = results.flat();
  if (
    jobResult === "success" &&
    outcomes.every((result) => result["status"] === "passed")
  )
    return { outcome: "passed" };

  for (const [index, result] of outcomes.entries()) {
    const project = tests[index]?.["projectName"];
    if (project !== "desktop" && project !== "mobile") continue;
    if (result?.["status"] !== "failed") continue;
    if (
      !records(result["errors"]).some(
        (error) =>
          typeof error["message"] === "string" &&
          error["message"].includes("expect("),
      )
    )
      continue;
    return {
      outcome: "reproduced",
      project,
      reproduction:
        "Run the linked Pocket Courier browser check and follow the failure trace.",
      actual: "The browser assertion did not match the expected behavior.",
    };
  }
  return fallback;
}
