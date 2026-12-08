import { rejectedAgentPaths } from "../packages/workflow/src/policy.ts";
import { readChanges } from "./git-changes.ts";

const [base, head] = process.argv.slice(2);

if (!base || !head || process.argv.length !== 4) {
  throw new Error("Usage: pnpm check:agent-patch <base> <head>");
}

const rejected = rejectedAgentPaths(readChanges(base, head));

if (rejected.length > 0) {
  console.error("Agent patch rejected. Engineer review is required for:");
  for (const path of rejected) {
    console.error(JSON.stringify(path));
  }
  process.exitCode = 1;
} else {
  console.log("Agent patch paths and file modes passed.");
}
