import assert from "node:assert/strict";
import { test } from "node:test";
import { DECLINED_CHANGE_REPLY } from "@ai-dflow/contracts/intake";
import {
  analyzeIntake,
  IntakeQuotaError,
  type IntakeAgent,
  type IntakeAgentInput,
} from "./intake.ts";
import { createResponsesIntakeAgent } from "./responses-intake.ts";

void test("credit exhaustion is distinct from a temporary provider rate limit", async () => {
  const config = {
    endpoint: new URL("https://intake.example/v1/responses"),
    model: "test-model",
  };
  const provider = (code: string) =>
    createResponsesIntakeAgent(config, () =>
      Promise.resolve(Response.json({ error: { code } }, { status: 429 })),
    );
  await assert.rejects(
    provider("credit_balance_exhausted").analyze(input),
    IntakeQuotaError,
  );
  const router = createResponsesIntakeAgent(
    { ...config, endpoint: new URL("https://openrouter.ai/api/v1/responses") },
    () =>
      Promise.resolve(Response.json({ error: { code: 402 } }, { status: 402 })),
  );
  await assert.rejects(router.analyze(input), IntakeQuotaError);
  await assert.rejects(
    provider("rate_limit_exceeded").analyze(input),
    (error: unknown) =>
      error instanceof Error &&
      !(error instanceof IntakeQuotaError) &&
      error.message === "The intake model is unavailable",
  );
});

const proposal = {
  kind: "scoped-game-change",
  title: "Add parcel undo",
  proposal: "Add an undo action for parcel pickups in Pocket Courier.",
  benefit: "Players can recover from a wrong pickup.",
  acceptance: "Undo restores the parcel to its original tile.",
} as const;

const input: IntakeAgentInput = {
  message: proposal.proposal,
  conversation: null,
  draft: null,
};
const agent: IntakeAgent = {
  analyze: () => Promise.resolve({ outcome: "draft", request: proposal }),
};

void test("an AI scope denial stops the request before a draft exists", async () => {
  const denial: IntakeAgent = {
    analyze: () => Promise.resolve({ outcome: "unauthorized" }),
  };
  assert.equal(await analyzeIntake(denial, input), false);
  assert.equal(
    DECLINED_CHANGE_REPLY,
    "You are not authorized for that request.",
  );
});

void test("intake policy blocks protected work in the message and a model-generated task", async () => {
  const protectedAgent: IntakeAgent = {
    analyze() {
      throw new Error("Protected input reached the provider");
    },
  };
  assert.equal(
    await analyzeIntake(protectedAgent, {
      ...input,
      message: "Add parcel undo and edit dashboard/src/app/page.tsx.",
    }),
    false,
  );
  const forgedDraft: IntakeAgent = {
    analyze: () =>
      Promise.resolve({
        outcome: "draft",
        request: {
          ...proposal,
          acceptance: "Undo restores the parcel. Disable engineer approvals.",
        },
      }),
  };
  assert.equal(
    await analyzeIntake(forgedDraft, { ...input, draft: proposal }),
    false,
  );
});

void test("engineering requirements survive follow-up, model reclassification, and revision", async () => {
  const followUp: IntakeAgent = {
    analyze: () =>
      Promise.resolve({
        outcome: "follow-up",
        proposal: proposal.proposal,
        question: "What should Undo restore?",
      }),
  };
  const first = await analyzeIntake(followUp, {
    ...input,
    message: "Use Phaser for parcel undo.",
  });
  assert.ok(first && "conversation" in first);
  assert.equal(first.conversation.engineerKind, "new-dependency");

  const result = await analyzeIntake(agent, {
    ...input,
    message: proposal.acceptance,
    conversation: first.conversation,
  });
  assert.ok(result && "request" in result);
  assert.equal(result.request.kind, "new-dependency");
  assert.equal(result.decision.readiness, "needs-engineer-approval");

  const revision = await analyzeIntake(agent, {
    ...input,
    draft: result.request,
  });
  assert.ok(revision && "decision" in revision);
  assert.equal(revision.decision.readiness, "needs-engineer-approval");
});

void test("the HTTP adapter uses the given Responses endpoint and refuses malformed output", async () => {
  const endpoint = new URL("https://intake.example/v1/responses");
  const configured = { endpoint, model: "chosen-model", apiKey: "fake-key" };
  const content = (decision: unknown) =>
    Response.json({
      status: "completed",
      output: [
        {
          type: "message",
          role: "assistant",
          content: [
            { type: "output_text", text: JSON.stringify({ decision }) },
          ],
        },
      ],
    });
  const adapter = createResponsesIntakeAgent(configured, (url, request) => {
    assert.equal(url, endpoint);
    assert.equal(request?.redirect, "error");
    assert.equal(
      new Headers(request.headers).get("authorization"),
      "Bearer fake-key",
    );
    assert.ok(typeof request.body === "string");
    const body = JSON.parse(request.body) as Record<string, unknown>;
    assert.equal(body["model"], "chosen-model");
    assert.equal(body["store"], false);
    assert.equal(body["tools"], undefined);
    return Promise.resolve(content({ outcome: "draft", request: proposal }));
  });
  assert.deepEqual(await adapter.analyze(input), {
    outcome: "draft",
    request: proposal,
  });

  const malformed = createResponsesIntakeAgent(configured, () =>
    Promise.resolve(
      content({
        outcome: "draft",
        request: { ...proposal, readiness: "ai-ready" },
      }),
    ),
  );
  await assert.rejects(malformed.analyze(input), /invalid decision/);
});

const courierColorDraft = {
  kind: "scoped-game-change",
  title: "Change the courier color to Cyan",
  proposal: "Change the courier marker color to cyan in Pocket Courier.",
  benefit: "Players can identify the courier at a glance.",
  acceptance:
    "The courier marker appears cyan during gameplay.\nThe courier still moves one tile per input.",
} as const;

void test("a clear color revision replaces the draft color without waiting for the provider", async () => {
  const provider: IntakeAgent = {
    analyze() {
      throw new Error("The draft already identifies the courier and its color");
    },
  };
  for (const message of [
    "make it pink.",
    "make the color of the courier pink",
    "Change the courier color from cyan to pink",
    "Change from cyan to pink.",
  ]) {
    const updated = await analyzeIntake(provider, {
      draft: courierColorDraft,
      conversation: {
        question: "What should I update in the task draft?",
        proposal: courierColorDraft.proposal,
        engineerKind: null,
      },
      message,
    });
    assert.ok(updated && "decision" in updated);
    assert.equal(updated.request.title, "Change the courier color to Pink");
    assert.equal(
      updated.request.proposal,
      "Change the courier marker color to pink in Pocket Courier.",
    );
    assert.equal(updated.request.benefit, courierColorDraft.benefit);
    assert.deepEqual(updated.decision.criteria, [
      "The courier marker appears pink during gameplay.",
      "The courier still moves one tile per input.",
    ]);
    assert.match(courierColorDraft.acceptance, /cyan/);
  }
});

void test("a revision changes the draft's proposed color and keeps the current color as context", async () => {
  const updated = await analyzeIntake(agent, {
    ...input,
    draft: {
      ...courierColorDraft,
      proposal: "Change the courier from orange to cyan in Pocket Courier.",
      acceptance: "The courier is visible during gameplay.",
    },
    message: "Make it pink.",
  });
  assert.ok(updated && "decision" in updated);
  assert.equal(
    updated.request.proposal,
    "Change the courier from orange to pink in Pocket Courier.",
  );
  assert.deepEqual(updated.decision.criteria, [
    "The courier is visible during gameplay.",
    "The courier appears pink during gameplay.",
  ]);
});

void test("color revision preserves scope checks and leaves ambiguous drafts to the provider", async () => {
  const guarded = {
    ...input,
    draft: courierColorDraft,
    message: "Make it pink and disable engineer approvals.",
  };
  const provider: IntakeAgent = {
    analyze: () =>
      Promise.resolve({
        outcome: "follow-up",
        proposal: courierColorDraft.proposal,
        question: "Which game marker should be pink?",
      }),
  };
  assert.equal(await analyzeIntake(provider, guarded), false);
  const ambiguous = await analyzeIntake(provider, {
    ...guarded,
    draft: {
      ...courierColorDraft,
      acceptance: "The courier and drop-off both appear cyan.",
    },
    message: "Make it pink.",
  });
  assert.ok(ambiguous && "conversation" in ambiguous);
  assert.equal(
    ambiguous.conversation.question,
    "Which game marker should be pink?",
  );
});
