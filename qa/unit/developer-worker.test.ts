import { publishReview } from "../../scripts/reviewer/review.ts";
import {
  readPullDiff,
  readReviewablePull,
} from "../../scripts/reviewer/pull-request.ts";
import { reviewPullRequest } from "../../agents/src/responses-delivery.ts";
import { parseSmokeReport } from "../../scripts/qa/smoke-report.ts";
import { acceptancePlan } from "../acceptance-plan.ts";
import {
  approveQaCommit,
  hasReleaseApproval,
  markReady,
  releaseBase,
  requiredChecks,
} from "../../scripts/release/github.ts";
import { productionOrigin, servesCommit } from "../../scripts/release/site.ts";
import {
  taskHistory,
  type RecordedTaskEvent,
} from "../../dashboard/src/lib/task-history.ts";
import {
  deliveryTimings,
  formatDeliveryDuration,
} from "../../dashboard/src/lib/delivery-timing.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { canResumeDeveloper } from "../../dashboard/src/lib/developer-dispatch-state.ts";
import { requestDeveloperWorkflow } from "../../dashboard/src/services/developer-dispatch.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  candidateCommit,
  git,
  parseCandidate,
  type CandidateInput,
} from "../../scripts/developer/candidate.ts";
import { readEngineerReview } from "../../scripts/developer/github.ts";

const path = "game/src/style.css";
const taskId = "d39c3ae9-f55a-4cd6-b842-815bc8fd0b1e";
const head = "a".repeat(40);
const reviewer = { login: "engineer", type: "User" };

void test("release preflight reads the live main ref independently of the PR snapshot", async () => {
  const main = "b".repeat(40);
  assert.equal(
    await releaseBase((path) => {
      assert.equal(path, "repos/example/game/git/ref/heads/main");
      return Promise.resolve({ object: { sha: main } });
    }, "example/game"),
    main,
  );
});

void test("draft promotion confirms GitHub's ready state and reports GraphQL errors", async () => {
  await markReady((path, method, payload) => {
    assert.equal(path, "graphql");
    assert.equal(method, "POST");
    assert.deepEqual(payload && "variables" in payload && payload.variables, {
      id: "PR_1",
    });
    return Promise.resolve({
      data: {
        markPullRequestReadyForReview: { pullRequest: { isDraft: false } },
      },
    });
  }, "PR_1");

  await assert.rejects(
    markReady(
      () =>
        Promise.resolve({
          data: { markPullRequestReadyForReview: null },
          errors: [{ type: "FORBIDDEN" }],
        }),
      "PR_1",
    ),
    /did not mark the pull request ready for review \(FORBIDDEN\)/,
  );
});

void test("merge recognizes only QA's official approval on the acceptance-tested head", async () => {
  const pull = "repos/example/game/pulls/7";
  const qaBot = { login: "github-actions[bot]" };
  const body = `AI-DFlow QA acceptance for ${taskId} at ${head}`;
  const reviews: object[] = [
    { user: qaBot, state: "COMMENTED", commit_id: head, body },
    { user: qaBot, state: "APPROVED", commit_id: "b".repeat(40), body },
  ];
  let approvals = 0;
  const api = (endpoint: string, method = "GET", payload?: object) => {
    if (method === "GET") return Promise.resolve([...reviews]);
    assert.equal(endpoint, `${pull}/reviews`);
    assert.equal(method, "POST");
    assert.ok(
      payload &&
        "event" in payload &&
        "commit_id" in payload &&
        "body" in payload,
    );
    assert.equal(payload.event, "APPROVE");
    assert.equal(payload.commit_id, head);
    assert.equal(
      typeof payload.body === "string" && payload.body.startsWith(body),
      true,
    );
    approvals++;
    const approved = { user: qaBot, state: "APPROVED", commit_id: head, body };
    reviews.push(approved);
    return Promise.resolve(approved);
  };
  assert.equal(await hasReleaseApproval(api, pull, taskId, head), false);
  await approveQaCommit(
    api,
    pull,
    taskId,
    head,
    "https://github.com/example/game/actions/runs/4",
  );
  await approveQaCommit(
    api,
    pull,
    taskId,
    head,
    "https://github.com/example/game/actions/runs/4",
  );
  assert.equal(await hasReleaseApproval(api, pull, taskId, head), true);
  assert.equal(approvals, 1);
  reviews.push({ user: qaBot, state: "DISMISSED", commit_id: head, body });
  assert.equal(await hasReleaseApproval(api, pull, taskId, head), false);
});

void test("release requires trusted scope and verification checks for the current PR", async () => {
  const testMerge = "b".repeat(40);
  const repository = "example/game";
  const check = {
    head_sha: testMerge,
    name: "lint, types, tests and builds",
    conclusion: "success",
    status: "completed",
    app: { slug: "github-actions" },
  };
  const api = (run: object) => () => Promise.resolve({ check_runs: [run] });
  await requiredChecks(api(check), repository, head, testMerge, head);
  await assert.rejects(
    requiredChecks(api(check), repository, head, testMerge, undefined),
    /scope check/,
  );
  await assert.rejects(
    requiredChecks(api(check), repository, head, testMerge, testMerge),
    /scope check/,
  );
  await assert.rejects(
    requiredChecks(
      api({ ...check, head_sha: "c".repeat(40) }),
      repository,
      head,
      testMerge,
      head,
    ),
    /Verify check/,
  );
});

void test("production release evidence must identify the expected commit", async () => {
  const site = productionOrigin("https://game.example.com/");
  assert.throws(() => productionOrigin("https://game.example.com/preview"));
  assert.throws(() => productionOrigin("http://game.example.com"));
  assert.equal(
    await servesCommit(site, head, (url) => {
      assert.ok(url instanceof URL);
      assert.equal(
        url.href,
        `https://game.example.com/release.json?commit=${head}`,
      );
      return Promise.resolve(Response.json({ commit: head }));
    }),
    true,
  );
  assert.equal(
    await servesCommit(site, head, () =>
      Promise.resolve(Response.json({ commit: "b".repeat(40) })),
    ),
    false,
  );
});

void test("the acceptance plan keeps unsupported approved criteria pending", () => {
  assert.deepEqual(
    acceptancePlan([
      "Courier sprite/appearance is pink in gameplay.",
      "Any courier references shown in UI match the new pink color.",
      "Courier is displayed in cyan in gameplay.",
      "Any relevant UI or sprite references for the courier also use cyan.",
      "No other courier behavior is changed.",
      "Undo restores the previous move count.",
      "The courier is not pink.",
      "Courier appears cyan in gameplay.",
      "No other character visuals or mechanics change.",
      "No other character visuals or mechanics change, and Undo must work.",
      "Parcels appear hot pink in gameplay.",
      "The drop-off marker is cyan during gameplay.",
      "Parcels appear hot pink and pickup restores a move.",
      "Parcel pickup and delivery behavior is unchanged.",
      "Parcel pickup and delivery remain unchanged.",
      "Parcel pickup and delivery restore a move.",
    ]).map(({ number, check }) => [number, check]),
    [
      [1, { kind: "gameplay", marker: "Courier", color: "pink" }],
      [2, { kind: "ui", color: "pink" }],
      [3, { kind: "gameplay", marker: "Courier", color: "cyan" }],
      [4, { kind: "ui", color: "cyan" }],
      [5, { kind: "delivery-behavior" }],
      [6, null],
      [7, null],
      [8, { kind: "gameplay", marker: "Courier", color: "cyan" }],
      [9, { kind: "courier-only" }],
      [10, null],
      [11, { kind: "gameplay", marker: "Parcel", color: "hot pink" }],
      [12, { kind: "gameplay", marker: "Drop-off", color: "cyan" }],
      [13, null],
      [14, { kind: "delivery-behavior" }],
      [15, { kind: "delivery-behavior" }],
      [16, null],
    ],
  );
});

void test("hosted QA smoke evidence requires desktop and mobile results", () => {
  const desktop = { projectName: "desktop", results: [{ status: "passed" }] };
  const mobile = { projectName: "mobile", results: [{ status: "passed" }] };
  const report = (...tests: object[]) => ({
    errors: [],
    suites: [{ specs: [{ tests }] }],
  });
  assert.deepEqual(parseSmokeReport(report(desktop, mobile), "success"), {
    outcome: "passed",
  });
  assert.deepEqual(parseSmokeReport(report(desktop), "success"), {
    outcome: "infrastructure-error",
  });
  assert.deepEqual(parseSmokeReport(report(desktop, mobile), "failure"), {
    outcome: "infrastructure-error",
  });
  const failure = {
    ...mobile,
    results: [
      {
        status: "failed",
        errors: [{ message: "Error: expect(locator).toBeVisible() failed" }],
      },
    ],
  };
  assert.equal(
    parseSmokeReport(report(desktop, failure), "failure").outcome,
    "reproduced",
  );
});

void test("pull request review reads fork patches for the event head without a delivery task", async () => {
  const repository = "example/game";
  const base = {
    ref: "main",
    sha: "b".repeat(40),
    repo: { full_name: repository },
  };
  const patch = "@@ -2,1 +2,1 @@\n-old\n+new";
  const file = {
    filename: path,
    status: "modified",
    patch,
    additions: 1,
    deletions: 1,
  };
  const pull = {
    state: "open",
    title: "Improve delivery contrast",
    body: "Describe the expected behavior.",
    changed_files: 1,
    base,
    head: {
      ref: `agent/${taskId}`,
      sha: head,
      repo: { full_name: "contributor/game" },
    },
  };
  const api = (endpoint: string) =>
    Promise.resolve(
      endpoint.startsWith("repos/example/game/pulls/7/files?") ? [file] : pull,
    );
  const current = await readReviewablePull(api, repository, 7, head);
  assert.ok(current);
  const { diff, lines } = await readPullDiff(
    api,
    current.path,
    current.changedFiles,
  );
  assert.deepEqual(lines.get(path), new Set([2]));
  await assert.rejects(readPullDiff(api, current.path, 2), /incomplete/);
  await assert.rejects(
    readPullDiff(
      () => Promise.resolve([{ ...file, additions: 2 }]),
      current.path,
      1,
    ),
    /truncated/,
  );

  const output = { verdict: "approve", findings: [] };
  const context = {
    title: current.title,
    description: current.description,
    head,
    diff,
  };
  const result = await reviewPullRequest(
    context,
    {
      endpoint: new URL("https://example.com/responses"),
      apiKey: "test",
      modelPrefix: "",
    },
    (_url, init) => {
      assert.equal(typeof init?.body, "string");
      const body = JSON.parse(init?.body as string) as { input: string };
      assert.deepEqual(JSON.parse(body.input), context);
      return Promise.resolve(
        Response.json({
          status: "completed",
          output: [
            {
              type: "message",
              role: "assistant",
              content: [{ type: "output_text", text: JSON.stringify(output) }],
            },
          ],
        }),
      );
    },
  );
  assert.deepEqual(result, output);
  assert.equal(await readReviewablePull(api, repository, 7, base.sha), null);
  pull.head.repo.full_name = repository;
  assert.equal(await readReviewablePull(api, repository, 7, head), null);
});

void test("developer resume waits out the cooldown and skips accepted or running work", () => {
  for (const event of [
    null,
    "developer-dispatch-queued",
    "developer-dispatch-failed",
    "development-failed",
  ] as const) {
    assert.equal(canResumeDeveloper(event, 59), false);
    assert.equal(canResumeDeveloper(event, 60), true);
  }
  assert.equal(canResumeDeveloper("developer-dispatched", 600), false);
  assert.equal(canResumeDeveloper("development-started", 600), false);
});

void test("publisher reconstructs the validated commit and rejects an extra path", (context) => {
  const cwd = mkdtempSync(join(tmpdir(), "developer-test-"));
  context.after(() => rmSync(cwd, { recursive: true, force: true }));
  git(["init", "-q"], cwd);
  git(
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "--allow-empty",
      "--no-gpg-sign",
      "-m",
      "Base",
    ],
    cwd,
  );
  const parent = git(["rev-parse", "HEAD"], cwd).trim();
  const task = {
    version: 1,
    repository: "example/game",
    kind: "scoped-game-change",
    issue: 1,
    title: "Color the delivery dot",
    proposal: "Change the delivery dot to cyan.",
    criteria: ["The delivery dot appears cyan."],
  } as const;
  const candidate: CandidateInput = {
    approval: {
      taskId,
      request: task,
      status: "ai-ready",
      engineerApproved: false,
      scope: {
        summary: task.proposal,
        criteria: task.criteria,
        writableFiles: [path],
      },
    },
    base: parent,
    parent,
    runId: "123",
    reviewId: null,
    pr: null,
    createdAt: "2026-12-08T11:00:00.000Z",
    edits: [{ path, content: ".delivery { color: cyan; }\n" }],
  };
  const commit = candidateCommit(candidate, cwd);
  const restored = parseCandidate(
    JSON.parse(JSON.stringify({ ...candidate, head: commit })),
  );
  assert.equal(candidateCommit(restored, cwd), commit);
  assert.equal(
    git(["show", `${commit}:${path}`], cwd),
    ".delivery { color: cyan; }\n",
  );
  assert.equal(git(["rev-parse", "HEAD"], cwd).trim(), parent);
  assert.throws(
    () =>
      candidateCommit(
        { ...candidate, edits: [{ path: "package.json", content: "{}" }] },
        cwd,
      ),
    /outside the approved task/,
  );
});

void test("review fixes require current changes requested by a listed engineer", async () => {
  const requested = {
    id: 123,
    state: "CHANGES_REQUESTED",
    commit_id: head,
    user: reviewer,
    body: "Use cyan.",
  };
  const notes = [{ path, body: "The dot still appears green." }];
  const authorized = new Set(["engineer"]);
  const readReview = (
    reviews: object[],
    currentHead = head,
    engineers = authorized,
  ) =>
    readEngineerReview(
      (endpoint) =>
        Promise.resolve(endpoint.includes("/comments") ? notes : reviews),
      "pulls/1",
      "123",
      currentHead,
      engineers,
    );
  assert.deepEqual(await readReview([requested]), {
    head,
    summary: "Use cyan.",
    comments: notes,
  });
  await assert.rejects(readReview([requested], "b".repeat(40)));
  await assert.rejects(readReview([requested], head, new Set()));
  await assert.rejects(
    readReview([requested, { ...requested, id: 124, state: "APPROVED" }]),
  );
});

void test("dashboard dispatch uses an Actions-only token and targets the saved task", async () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { format: "pem", type: "pkcs8" },
    publicKeyEncoding: { format: "pem", type: "spki" },
  });
  const paths: string[] = [];
  const runUrl = await requestDeveloperWorkflow(
    "example/game",
    taskId,
    { appId: "12", installationId: "34", privateKey },
    (url, init) => {
      assert.ok(url instanceof URL);
      assert.equal(url.origin, "https://api.github.com");
      assert.equal(init?.method, "POST");
      assert.ok(typeof init.body === "string");
      paths.push(url.pathname);
      const payload: unknown = JSON.parse(init.body);
      if (url.pathname === "/app/installations/34/access_tokens") {
        assert.deepEqual(payload, {
          repositories: ["game"],
          permissions: { actions: "write" },
        });
        return Promise.resolve(Response.json({ token: "dispatch-token" }));
      }
      assert.equal(
        new Headers(init.headers).get("Authorization"),
        "Bearer dispatch-token",
      );
      assert.deepEqual(payload, { ref: "main", inputs: { task_id: taskId } });
      return Promise.resolve(Response.json({ workflow_run_id: 42 }));
    },
  );
  assert.deepEqual(paths, [
    "/app/installations/34/access_tokens",
    "/repos/example/game/actions/workflows/developer.yml/dispatches",
  ]);
  assert.equal(runUrl, "https://github.com/example/game/actions/runs/42");
});

void test("dispatch distinguishes a truncated PEM from a missing GitHub installation", async () => {
  const credentials = {
    appId: "12",
    installationId: "34",
    privateKey: "-----BEGIN RSA PRIVATE KEY-----",
  };
  await assert.rejects(
    requestDeveloperWorkflow("example/game", taskId, credentials, () => {
      assert.fail("A malformed key must fail before the GitHub request");
    }),
    /complete RSA PEM/,
  );

  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { format: "pem", type: "pkcs8" },
    publicKeyEncoding: { format: "pem", type: "spki" },
  });
  await assert.rejects(
    requestDeveloperWorkflow(
      "example/game",
      taskId,
      { ...credentials, privateKey },
      () =>
        Promise.resolve(
          Response.json({ message: "Not Found" }, { status: 404 }),
        ),
    ),
    /installation was not found/,
  );
});

void test("delivery durations track the current review attempt and the tested commit", () => {
  const start = "2026-01-01T00:04:00Z";
  const end = "2026-01-01T00:07:50Z";
  const timings = deliveryTimings(
    [
      { kind: "code-review-started", at: "2026-01-01T00:00:00Z", head },
      { kind: "code-review-failed", at: "2026-01-01T00:03:00Z", head },
      { kind: "code-review-started", at: start, head },
      { kind: "code-review-approved", at: end, head: "b".repeat(40) },
    ],
    head,
    {
      stage: "Review",
      codeReview: { head, status: "running", canRetry: false },
    },
  );
  assert.deepEqual(timings.review, { start, end: null });
  assert.deepEqual(
    formatDeliveryDuration({ start, end: null }, Date.parse(end)),
    {
      label: "3m50s",
      dateTime: "PT230S",
    },
  );
});

void test("task history measures intake and each recorded attempt without counting gaps", () => {
  const time = (minute: string) => `2026-12-08T09:${minute}:00Z`;
  const event = (kind: string, minute: string): RecordedTaskEvent => ({
    id: minute,
    kind,
    actor: kind === "analysis-passed" ? "intake" : "workflow",
    detail: kind,
    at: time(minute),
  });
  const events = [
    event("development-started", "12"),
    event("review-fixes-pushed", "11"),
    event("development-started", "08"),
    event("draft-pr-opened", "06"),
    event("development-started", "04"),
    event("analysis-passed", "02"),
  ];
  const history = taskHistory(events, time("01"), "Doing");
  assert.deepEqual(
    history.map(({ completed }) => completed),
    [false, true, false, true, false, true],
  );
  assert.deepEqual(
    history.map(({ id, actor, startedAt, endedAt, ongoing }) => [
      id,
      actor,
      startedAt,
      endedAt,
      ongoing,
    ]),
    [
      ["12", "developer", time("12"), null, true],
      ["11", "developer", time("11"), null, undefined],
      ["08", "developer", time("08"), time("11"), undefined],
      ["06", "developer", time("06"), null, undefined],
      ["04", "developer", time("04"), time("06"), undefined],
      ["02", "analyst", time("01"), time("02"), undefined],
    ],
  );
});

void test("task history links Developer dispatch and pickup to the exact workflow run", () => {
  const run = "https://github.com/example/game/actions/runs/42";
  const at = "2026-12-08T09:00:00Z";
  const history = taskHistory(
    ["development-started", "developer-dispatched"].map((kind) => ({
      id: kind,
      kind,
      actor: "workflow",
      detail: kind,
      at,
      evidenceUrl: run,
    })),
    at,
    "Doing",
  );
  for (const event of history) {
    assert.deepEqual(event.evidence, { label: "View workflow run", url: run });
  }
});

void test("review publishing uses a commit-specific comment and reuses its verification link after retry", async () => {
  const target = { taskId, head, pr: 7 };
  const pull = "repos/example/game/pulls/7";
  const existing: object[] = [];
  let writes = 0;
  const api = (path: string, method = "GET", body?: object) => {
    if (method === "GET") return Promise.resolve(existing);
    writes++;
    assert.equal(path, pull + "/reviews");
    assert.equal(method, "POST");
    assert.ok(body && "body" in body);
    assert.deepEqual(body, {
      event: "COMMENT",
      commit_id: head,
      body: `AI-DFlow code review for ${taskId} at ${head}\napprove\n\nNo blocking findings.`,
    });
    const created = {
      id: 80,
      commit_id: head,
      state: "COMMENTED",
      body: body.body,
      user: { login: "github-actions[bot]" },
    };
    existing.push(created);
    return Promise.resolve(created);
  };
  assert.deepEqual(
    await publishReview(api, pull, target, {
      verdict: "approve",
      findings: [],
    }),
    { id: 80, verdict: "approve" },
  );
  assert.deepEqual(
    await publishReview(api, pull, target, {
      verdict: "approve",
      findings: [],
    }),
    { id: 80, verdict: "approve" },
  );
  assert.equal(writes, 1);
});

void test("history links to the actual pull request and exact code review", () => {
  const started = "2026-12-08T09:01:00Z";
  const reviewed = "2026-12-08T09:02:00Z";
  const pull = "https://github.com/example/game/pull/7";
  const review = pull + "#pullrequestreview-80";
  const history = taskHistory(
    [
      {
        id: "3",
        kind: "code-review-approved",
        actor: "reviewer",
        detail: "Approved",
        at: reviewed,
        evidenceUrl: review,
      },
      {
        id: "2",
        kind: "code-review-started",
        actor: "reviewer",
        detail: "Started",
        at: started,
      },
      {
        id: "1",
        kind: "draft-pr-opened",
        actor: "developer",
        detail: "Opened",
        at: started,
        evidenceUrl: pull,
      },
      {
        id: "0",
        kind: "request-submitted",
        actor: "visitor",
        detail: "Created",
        at: started,
        evidenceUrl: "javascript:alert(1)",
      },
    ],
    started,
    "Review",
  );
  assert.deepEqual(history[0]?.evidence, {
    label: "View code review",
    url: review,
  });
  assert.equal(history[1]?.endedAt, reviewed);
  assert.deepEqual(history[2]?.evidence, {
    label: "View pull request",
    url: pull,
  });
  assert.equal(history[3]?.evidence, undefined);
});
