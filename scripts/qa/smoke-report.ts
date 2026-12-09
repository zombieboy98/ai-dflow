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
): SmokeResult {
  const report = asRecord(value);
  const fallback = { outcome: "infrastructure-error" } as const;
  if (!report || !Array.isArray(report["errors"]) || report["errors"].length)
    return fallback;
  const tests = testsIn(report["suites"]);
  const desktop = tests.find((test) => test["projectName"] === "desktop");
  const mobile = tests.find((test) => test["projectName"] === "mobile");
  if (tests.length !== 2 || !desktop || !mobile) return fallback;

  const results = [desktop, mobile].map((test) => records(test["results"]));
  if (results.some((items) => items.length !== 1)) return fallback;
  const outcomes = results.flat();
  if (
    jobResult === "success" &&
    outcomes.every((result) => result["status"] === "passed")
  )
    return { outcome: "passed" };

  for (const project of ["desktop", "mobile"] as const) {
    const result = outcomes[project === "desktop" ? 0 : 1];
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
        "Run the embedded Pocket Courier smoke test and follow the failing browser's trace.",
      actual:
        "The browser smoke test stopped before completing the delivery and persistence checks.",
    };
  }
  return fallback;
}
