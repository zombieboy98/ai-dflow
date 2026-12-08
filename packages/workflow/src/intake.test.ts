import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseChangeRequest,
  type ChangeRequest,
} from "@ai-dflow/contracts/intake";
import { assessChangeRequest } from "./intake.ts";

const undo: ChangeRequest = {
  kind: "scoped-game-change",
  title: "Undo a parcel pickup",
  proposal: "Fix the disappearing parcel after undoing a pickup on level 1.",
  acceptance:
    "The parcel reappears at its original tile and the move count is restored.",
};

void test("a scoped bug with an observable outcome proceeds to maintainer triage", () => {
  assert.equal(assessChangeRequest(undo).decision, "eligible");
});

void test("incomplete requests get actionable feedback", () => {
  const result = assessChangeRequest({
    ...undo,
    proposal: "Please fix",
    acceptance: "It works",
  });
  assert.equal(result.decision, "needs-details");
  assert.match(result.reasons.join(" "), /steps that reproduce the bug/);
  assert.match(
    result.reasons.join(" "),
    /result a player or tester can observe/,
  );
});

void test("unrelated conversations and protected dashboard changes stop before task creation", () => {
  for (const title of [
    "Explain compound interest",
    "Tell me a joke about Pocket Courier",
    "Change the dashboard",
  ]) {
    const result = assessChangeRequest({
      ...undo,
      title,
      proposal: "Please do it.",
    });
    assert.equal(result.decision, "outside-scope");
    assert.ok(result.reasons.length);
  }
});

void test("the analyzer detects engineer changes even with the small-change option selected", () => {
  for (const [title, reason] of [
    ["Use Phaser for Pocket Courier", /library or engine/],
    ["Rewrite the game engine", /refactor or rewrite/],
    ["Add multiplayer to Pocket Courier", /architecture/],
    ["Change the save format", /migration plan/],
  ] as const) {
    const result = assessChangeRequest({ ...undo, title });
    assert.equal(result.decision, "needs-engineer");
    assert.match(result.reasons.join(" "), reason);
  }
});

void test("request parsing normalizes input and rejects unknown kinds and oversize fields", () => {
  assert.deepEqual(
    parseChangeRequest({ ...undo, title: " " + undo.title + " " }),
    undo,
  );
  assert.equal(parseChangeRequest({ ...undo, kind: "ai-ready" }), null);
  assert.equal(
    parseChangeRequest({ ...undo, status: "ai-ready", engineerApproved: true }),
    null,
  );
  assert.equal(
    parseChangeRequest({ ...undo, proposal: "a".repeat(401) }),
    null,
  );
});
