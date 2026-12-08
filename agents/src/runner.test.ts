import assert from "node:assert/strict";
import { test } from "node:test";
import type { QaEvidence } from "@ai-dflow/contracts/agents";
import {
  assertApprovedPatch,
  authorizeMerge,
  nextAfterQa,
} from "@ai-dflow/workflow/delivery";
import { createResponsesDeliveryAdapter } from "./responses-delivery.ts";
import { configuredResponsesProvider } from "./responses-provider.ts";
import { runAgent, type AgentAdapter } from "./runner.ts";

const head = "a".repeat(40);
const other = "b".repeat(40);
const task = {
  version: 1,
  repository: "local/pocket-courier",
  kind: "scoped-game-change",
  issue: 1,
  title: "Undo",
  proposal: "Add an Undo action for the last parcel pickup.",
  criteria: ["Restore parcel"],
} as const;
const approval = {
  request: task,
  status: "ai-ready",
  engineerApproved: false,
  scope: {
    summary: task.proposal,
    criteria: task.criteria,
    writableFiles: ["game/src/engine.ts"],
  },
} as const;
const input = {
  task,
  approval,
  head,
};
const pass: QaEvidence = { head, outcome: "passed", report: "playwright.json" };
const fail: QaEvidence = {
  head,
  outcome: "reproduced",
  report: "playwright.json",
  reproduction: "Undo the pickup",
};

void test("live adapter selects role models and sends only role evidence", async () => {
  const responses = {
    "openai/gpt-6.1-sol": {
      edits: [
        { path: "game/src/engine.ts", content: "export const undo = true;" },
      ],
    },
    "openai/gpt-6.1-terra": { verdict: "approve", findings: [] },
    "openai/gpt-5.4-mini": { testPlan: ["Undo the pickup"] },
  } as const;
  const models: unknown[] = [];
  const provider = configuredResponsesProvider({
    OPEN_ROUTER_KEY: "fake-router",
    OPENAI_API_KEY: "fake-openai",
  });
  const adapter = createResponsesDeliveryAdapter(provider, (url, request) => {
    assert.ok(url instanceof URL);
    assert.equal(url.href, "https://openrouter.ai/api/v1/responses");
    assert.equal(
      new Headers(request?.headers).get("Authorization"),
      "Bearer fake-router",
    );
    assert.ok(typeof request?.body === "string");
    const body = JSON.parse(request.body) as Record<string, unknown>;
    assert.equal(body["tools"], undefined);
    const model = body["model"] as keyof typeof responses;
    models.push(model);
    assert.ok(typeof body["input"] === "string");
    const payload = JSON.parse(body["input"]) as { evidence: object };
    assert.deepEqual(
      Object.keys(payload.evidence),
      model === "openai/gpt-6.1-sol"
        ? ["files"]
        : model === "openai/gpt-6.1-terra"
          ? ["diff"]
          : ["observation"],
    );
    return Promise.resolve(
      Response.json({
        status: "completed",
        output: [
          {
            type: "message",
            role: "assistant",
            content: [
              { type: "output_text", text: JSON.stringify(responses[model]) },
            ],
          },
        ],
      }),
    );
  });
  await runAgent("developer", input, adapter, { readGameFile: () => "source" });
  await runAgent("reviewer", input, adapter, {
    readCandidateDiff: () => "diff",
  });
  await runAgent("qa", input, adapter, { observeCandidate: () => pass });
  assert.deepEqual(models, [
    "openai/gpt-6.1-sol",
    "openai/gpt-6.1-terra",
    "openai/gpt-5.4-mini",
  ]);
});

void test("developer replies exactly and opens no tools when a request is outside its context", async () => {
  let called = false;
  for (const task of [
    { ...input.task, title: "Tell me a joke about Pocket Courier" },
    { ...input.task, title: "Change the taskboard" },
    {
      ...input.task,
      title: "What is the weather?",
      proposal: "Get a forecast",
      criteria: ["Get a forecast"],
    },
  ]) {
    const refused = await runAgent(
      "developer",
      { ...input, task },
      () => {
        called = true;
        return Promise.resolve({});
      },
      {},
    );
    assert.deepEqual(refused, {
      status: "outside-context",
      reply: "That is outside my context",
    });
  }
  assert.equal(called, false);
});

void test("unapproved work cannot reach the adapter even with a ready label", async () => {
  let called = false;
  const adapter: AgentAdapter = () => {
    called = true;
    return Promise.resolve({});
  };

  const largerTask = { ...task, kind: "new-dependency" } as const;
  await assert.rejects(
    runAgent(
      "developer",
      {
        ...input,
        task: largerTask,
        approval: { ...approval, request: largerTask },
      },
      adapter,
      {},
    ),
    /Needs Engineer Approval/,
  );
  await assert.rejects(
    runAgent(
      "developer",
      {
        ...input,
        task: largerTask,
        approval: {
          ...approval,
          status: "needs-ai-ready",
          request: largerTask,
          engineerApproved: true,
          scope: null,
        },
      },
      adapter,
      {},
    ),
    /Needs AI Ready/,
  );
  await assert.rejects(
    runAgent(
      "developer",
      { ...input, task: { ...task, issue: 2 } },
      adapter,
      {},
    ),
    /different task/,
  );
  await assert.rejects(
    runAgent(
      "developer",
      { ...input, task: { ...task, criteria: ["Replace save format"] } },
      adapter,
      {},
    ),
    /requires fresh approval/,
  );
  assert.equal(called, false);
});

void test("developer sees only its skill and tool, and cannot read protected paths or emit protected edits", async () => {
  const adapter: AgentAdapter = async (request, invoke) => {
    assert.match(request.skill, /name: pocket-courier-developer/);
    assert.deepEqual(request.tools, ["read-game-file"]);
    assert.deepEqual(request.approvedScope, approval.scope);
    assert.deepEqual(request.writableFiles, ["game/src/engine.ts"]);
    await assert.rejects(invoke({ tool: "observe-candidate" }), /forbidden/);
    await assert.rejects(
      invoke({ tool: "read-game-file", path: "game/src/../../.env" }),
      /unavailable/,
    );
    assert.equal(
      await invoke({ tool: "read-game-file", path: "game/src/engine.ts" }),
      "source",
    );
    return { edits: [{ path: "game/src/package.json", content: "{}" }] };
  };

  let files = 0;
  await assert.rejects(
    runAgent("developer", input, adapter, {
      readGameFile: (_path, target) => {
        assert.equal(target, head);
        files += 1;
        return "source";
      },
    }),
    /outside the approved scope/,
  );
  assert.equal(files, 1);

  await assert.rejects(
    runAgent(
      "developer",
      input,
      () =>
        Promise.resolve({
          edits: [{ path: "game/src/main.ts", content: "export {};" }],
        }),
      {},
    ),
    /outside the approved scope/,
  );
  const patch = await runAgent(
    "developer",
    input,
    () =>
      Promise.resolve({
        edits: [{ path: "game/src/engine.ts", content: "export {};" }],
      }),
    {},
  );
  assert.equal(patch.status, "completed");
  assert.deepEqual(patch.output.edits, [
    { path: "game/src/engine.ts", content: "export {};" },
  ]);
});

void test("the trusted publisher checks the actual Git tree against the approved files and modes", () => {
  const edit = {
    path: "game/src/engine.ts",
    oldMode: "100644",
    newMode: "100644",
  };
  assert.doesNotThrow(() => assertApprovedPatch(task, approval, [edit]));
  assert.throws(
    () =>
      assertApprovedPatch(task, approval, [
        { ...edit, path: "game/src/main.ts" },
      ]),
    /exceeds approved scope/,
  );
  assert.throws(
    () => assertApprovedPatch(task, approval, [{ ...edit, newMode: "120000" }]),
    /exceeds approved scope/,
  );
});

void test("reviewer findings are limited to reviewed diff lines and cannot edit or merge", async () => {
  await assert.rejects(
    runAgent(
      "reviewer",
      input,
      async (request, invoke) => {
        assert.match(request.skill, /name: pocket-courier-reviewer/);
        assert.deepEqual(request.task, task);
        assert.deepEqual(request.approvedScope, approval.scope);
        await assert.rejects(
          invoke({ tool: "merge", sha: head }),
          /Unknown agent tool/,
        );
        await assert.rejects(
          invoke({ tool: "observe-candidate" }),
          /forbidden/,
        );
        return { verdict: "approve", edits: [] };
      },
      {},
    ),
    /Unexpected agent response fields/,
  );
  await assert.rejects(
    runAgent(
      "reviewer",
      input,
      () =>
        Promise.resolve({
          verdict: "request-changes",
          findings: [
            {
              category: "correctness",
              path: "game/src/engine.ts",
              line: 12,
              message:
                "When undo restores a pickup, also restore the parcel to its original tile.",
            },
          ],
        }),
      { reviewLines: new Map([["game/src/engine.ts", new Set([7])]]) },
    ),
    /assigned diff/,
  );
});

void test("review gates accept substantive findings and reject a lint-only category", async () => {
  const finding = {
    path: "game/src/engine.ts",
    line: 7,
    message:
      "Undo after a pickup loses the parcel. Restore parcel position with the rest of the snapshot.",
  };
  const reviewLines = new Map([[finding.path, new Set([finding.line])]]);
  const review = (
    category: string,
    verdict: "approve" | "request-changes" = "request-changes",
  ) =>
    runAgent(
      "reviewer",
      input,
      () =>
        Promise.resolve({
          verdict,
          findings: [{ ...finding, category }],
        }),
      { reviewLines },
    );

  const result = await review("correctness");
  assert.equal(result.status, "completed");
  assert.deepEqual(result.output.findings, [
    { ...finding, category: "correctness" },
  ]);
  await assert.rejects(review("lint"), /substantive review finding category/);
  await assert.rejects(
    review("correctness", "approve"),
    /empty list of blocking findings/,
  );
});

void test("QA can observe only its assigned candidate and cannot forge a pass", async () => {
  await assert.rejects(
    runAgent(
      "qa",
      input,
      async (request, invoke) => {
        assert.match(request.skill, /name: pocket-courier-qa/);
        assert.deepEqual(request.task, task);
        assert.deepEqual(request.approvedScope, approval.scope);
        await assert.rejects(
          invoke({ tool: "read-game-file", path: "game/src/engine.ts" }),
          /forbidden/,
        );
        await assert.rejects(
          invoke({ tool: "observe-candidate", url: "https://example.invalid" }),
          /Unexpected/,
        );
        await assert.rejects(
          invoke({ tool: "observe-candidate" }),
          /different head/,
        );
        return { testPlan: ["Undo the pickup"], outcome: "passed" };
      },
      { observeCandidate: () => ({ ...pass, head: other }) },
    ),
    /Unexpected agent response fields/,
  );
});

void test("merge requires matching review, QA, and required checks on the current head", () => {
  const merge = {
    task,
    approval,
    head,
    review: { issue: input.task.issue, verdict: "approve", head } as const,
    qa: pass,
    requiredChecksHead: head,
  };
  assert.deepEqual(authorizeMerge(merge), { expectedHead: head });
  assert.throws(() =>
    authorizeMerge({ ...merge, review: { ...merge.review, head: other } }),
  );
  assert.throws(() =>
    authorizeMerge({ ...merge, qa: { ...pass, head: other } }),
  );
  assert.throws(() => authorizeMerge({ ...merge, qa: fail }));
  assert.throws(() => authorizeMerge({ ...merge, requiredChecksHead: other }));
});

void test("a chat task can run and authorize a review using its database identity", async () => {
  const chatTask = {
    ...task,
    version: 3,
    taskId: "d123c6f3-ec1b-4a06-8841-0514cf65d185",
    issue: null,
    story: {
      asA: "Pocket Courier player",
      iWant: task.proposal,
      soThat: "I can retry a pickup.",
    },
    requesterApprovedAt: "2026-12-08T00:00:00.000Z",
  } as const;
  const chatApproval = { ...approval, request: chatTask };
  const result = await runAgent(
    "developer",
    { task: chatTask, approval: chatApproval, head },
    () =>
      Promise.resolve({
        edits: [
          { path: "game/src/engine.ts", content: "export const undo = true;" },
        ],
      }),
    {},
  );
  assert.equal(result.status, "completed");
  assert.ok("taskId" in result);
  assert.equal(result.taskId, chatTask.taskId);
  const merge = {
    task: chatTask,
    approval: chatApproval,
    head,
    review: {
      issue: null,
      taskId: chatTask.taskId,
      verdict: "approve",
      head,
    } as const,
    qa: pass,
    requiredChecksHead: head,
  };
  assert.deepEqual(authorizeMerge(merge), { expectedHead: head });
  assert.throws(() =>
    authorizeMerge({
      ...merge,
      review: { ...merge.review, taskId: "another-task" },
    }),
  );
});

void test("only current reproduced failures consume the two-repair allowance", async () => {
  assert.equal(nextAfterQa(head, fail, 0), "repair");
  assert.equal(nextAfterQa(head, fail, 1), "repair");
  assert.equal(nextAfterQa(head, fail, 2), "blocked");
  assert.equal(nextAfterQa(other, fail, 0), "stale-evidence");
  assert.equal(
    nextAfterQa(head, { ...fail, outcome: "infrastructure-error" }, 0),
    "retry-ci",
  );

  await assert.rejects(
    runAgent(
      "developer",
      { ...input, repair: { evidence: fail, priorAttempts: 2 } },
      () => Promise.resolve({}),
      {},
    ),
    /automatic repair/,
  );
});

void test("developer does not call the adapter for stale review feedback", async () => {
  const adapter: AgentAdapter = () => {
    assert.fail("The adapter should not receive stale review feedback");
  };
  await assert.rejects(
    runAgent(
      "developer",
      {
        ...input,
        review: { head: other, summary: "Fix the undo label.", comments: [] },
      },
      adapter,
      {},
    ),
    /current developer candidate/,
  );
});
