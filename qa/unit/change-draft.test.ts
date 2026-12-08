import assert from "node:assert/strict";
import { test } from "node:test";
import { handleChangeRequest } from "@ai-dflow/workflow/intake";
import {
  confirmedStoryTime,
  newRequestMetadata,
  readConversation,
  readDraft,
  sealConfirmation,
  sealConversation,
  sealDraft,
} from "../../dashboard/src/lib/change-draft.ts";

const input = {
  kind: "scoped-game-change",
  title: "Add pickup undo",
  proposal: "Add an undo action for parcel pickups.",
  benefit: "Players can recover from an accidental pickup.",
  acceptance: "Undo restores the parcel to the same tile.",
} as const;

void test("draft tokens retain only the approved input shape and reject tampering", () => {
  const metadata = newRequestMetadata();
  const token = sealDraft(input, metadata);
  assert.deepEqual(readDraft(token)?.request, input);
  assert.deepEqual(readDraft(token)?.metadata, metadata);
  assert.equal(readDraft(token + "x"), null);
  const state = {
    proposal: input.proposal,
    question: "What should Undo restore?",
    engineerKind: "new-dependency",
  } as const;
  const conversation = sealConversation(state, metadata);
  assert.deepEqual(readConversation(conversation), {
    conversation: state,
    metadata,
  });
  assert.equal(readDraft(conversation), null);
  assert.equal(readConversation(token), null);
  const revision = sealConversation(state, metadata, token);
  assert.equal(readConversation(revision), null);
  assert.equal(readConversation(revision, token + "x"), null);
  assert.deepEqual(readConversation(revision, token)?.conversation, state);
});

void test("requester confirmation is valid only for the exact story and repository", () => {
  const draft = handleChangeRequest(input);
  assert.ok(draft);
  const repo = "example/pocket-courier";
  const token = sealConfirmation(draft, repo);
  const issueTime = Date.now();

  assert.ok(confirmedStoryTime(draft, repo, token, issueTime));
  assert.equal(
    confirmedStoryTime(draft, "example/another-repo", token, issueTime),
    null,
  );
  assert.equal(
    confirmedStoryTime(
      { ...draft, criteria: ["The parcel stays missing."] },
      repo,
      token,
      issueTime,
    ),
    null,
  );
  assert.equal(confirmedStoryTime(draft, repo, token, issueTime - 2000), null);
  assert.equal(
    confirmedStoryTime(draft, repo, token, issueTime + 8 * 24 * 60 * 60 * 1000),
    null,
  );
});
