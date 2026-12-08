import assert from "node:assert/strict";
import { test } from "node:test";
import {
  changeKinds,
  decideAgentStart,
  hasEngineerApproval,
  rejectedAgentPaths,
  requiresEngineerReview,
} from "./policy.ts";

void test("agent work requires maintainer triage and explicit readiness", () => {
  assert.equal(decideAgentStart(null, true, true), "Needs Triage");
  assert.equal(
    decideAgentStart("scoped-game-change", false, false),
    "Needs AI Ready",
  );
  assert.equal(decideAgentStart("scoped-game-change", true, false), "AI Ready");
});

void test("dependency, refactor, architecture, and save changes require engineer approval", () => {
  for (const kind of changeKinds.filter(
    (kind) => kind !== "scoped-game-change",
  )) {
    assert.equal(
      decideAgentStart(kind, true, false),
      "Needs Engineer Approval",
    );
    assert.equal(decideAgentStart(kind, false, true), "Needs AI Ready");
  }
});

void test("the agent patch boundary rejects protected paths, nested manifests and symlinks", () => {
  const changes = [
    { path: "game/src/engine.ts", oldMode: "100644", newMode: "100644" },
    { path: "game/assets/parcel.png", oldMode: "000000", newMode: "100644" },
    {
      path: "dashboard/src/app/page.tsx",
      oldMode: "100644",
      newMode: "100644",
    },
    { path: "game/src/package.json", oldMode: "000000", newMode: "100644" },
    { path: "pnpm-lock.yaml", oldMode: "100644", newMode: "100644" },
    { path: "game/src/bridge.ts", oldMode: "100644", newMode: "120000" },
    {
      path: "packages/contracts/src/save.ts",
      oldMode: "100644",
      newMode: "100644",
    },
  ];
  assert.deepEqual(
    rejectedAgentPaths(changes),
    changes.slice(2).map(({ path }) => path),
  );
});

void test("the review check treats changes to dependencies and shared contracts as protected", () => {
  assert.equal(
    requiresEngineerReview(["game/src/engine.ts", "README.md"]),
    false,
  );
  for (const path of [
    "game/package.json",
    "game/src/package.json",
    "packages/contracts/src/save.ts",
  ]) {
    assert.equal(requiresEngineerReview([path]), true, path);
  }
});

void test("an engineer must approve the exact commit and cannot approve their own change", () => {
  const engineers = new Set(["engineer"]);
  const approval = {
    reviewer: "Engineer",
    commit: "current",
    state: "APPROVED",
  };
  assert.equal(
    hasEngineerApproval([approval], engineers, "author", "current"),
    true,
  );
  assert.equal(
    hasEngineerApproval([approval], engineers, "author", "new"),
    false,
  );
  assert.equal(
    hasEngineerApproval([approval], engineers, "engineer", "current"),
    false,
  );
  assert.equal(
    hasEngineerApproval(
      [approval, { ...approval, state: "DISMISSED" }],
      engineers,
      "author",
      "current",
    ),
    false,
  );
});
