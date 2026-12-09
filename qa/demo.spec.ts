import assert from "node:assert/strict";
import { continueChangeRequest } from "@ai-dflow/workflow/intake";
import { expect, test } from "@playwright/test";

test("plays the embedded game and preserves progress after reload", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  const game = page.frameLocator('iframe[title="Play Pocket Courier"]');
  const levelTwo = game.getByRole("button", { name: /^Level 2/ });
  await expect(levelTwo).toBeDisabled();

  if (isMobile) {
    for (const direction of [
      "down",
      "down",
      "right",
      "down",
      "right",
      "right",
    ]) {
      await game.getByRole("button", { name: `Move ${direction}` }).tap();
    }
  } else {
    const grid = game.locator(".board");
    await grid.focus();
    for (const key of [
      "ArrowDown",
      "ArrowDown",
      "ArrowRight",
      "ArrowDown",
      "ArrowRight",
      "ArrowRight",
    ]) {
      await grid.press(key);
    }
  }

  await expect(game.getByRole("status")).toHaveText(
    "Delivered in 6 moves. Best: 6.",
  );
  await expect(levelTwo).toBeEnabled();
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("pocket-courier/save")),
    )
    .toContain('"unlockedLevel":2');
  await page.reload();
  await expect(levelTwo).toBeEnabled();
});

test("opens sample history and exposes the blocked approval", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Add one-step undo" }).click();
  const dialog = page.getByRole("dialog", { name: "Add one-step undo" });
  const events = dialog.getByRole("list", {
    name: "Task events, newest first",
  });
  await expect(events.getByRole("listitem").first()).toContainText(
    "Release verified",
  );
  await expect(events.getByRole("listitem").last()).toContainText(
    "Approved to start",
  );
  const release = events
    .getByRole("listitem")
    .filter({ hasText: "Release verified" });
  const completed = release.getByRole("img", { name: "Completed" });
  await expect(completed).toBeVisible();
  await expect(completed.locator("circle")).toHaveCSS(
    "fill",
    "rgb(35, 103, 80)",
  );
  const failed = events.getByRole("listitem").filter({ hasText: "QA failed" });
  await expect(failed.getByRole("img", { name: "Completed" })).toHaveCount(0);
  await expect(failed).toContainText("QA bot");
  await expect(failed).toContainText("Duration 50s");
  await expect(failed.locator("time")).toHaveAttribute(
    "datetime",
    "2026-12-08T09:15:12+08:00",
  );
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: /Redesign the save format/ }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Needs Engineer Approval",
  );
});

test("logs a Taskboard response failure and recovers when retried", async ({
  page,
}) => {
  let failTaskboard = true;
  await page.route("**/api/tasks", (route) => {
    return failTaskboard
      ? route.fulfill({
          status: 503,
          json: {
            error: "taskboard-unavailable",
            requestId: "taskboard-test-request",
          },
        })
      : route.fulfill({
          json: {
            mode: "live",
            tasks: [
              {
                id: "test-task",
                title: "Make the courier pink",
                stage: "Todo",
                readiness: "AI Ready",
              },
            ],
          },
        });
  });
  const warning = page.waitForEvent(
    "console",
    (message) =>
      message.type() === "warning" &&
      message.text().includes("Taskboard could not load tasks"),
  );
  await page.goto("/");
  const board = page.getByRole("region", { name: "Taskboard" });
  const retry = board.getByRole("button", { name: "Retry loading tasks" });
  await expect(retry).toBeVisible();
  assert.match((await warning).text(), /taskboard-test-request/);
  failTaskboard = false;
  await retry.click();
  await expect(
    board.getByRole("button", { name: "Make the courier pink" }),
  ).toBeVisible();
  await expect(retry).toHaveCount(0);
});

test("clarifies a request, reviews it, and returns to chat for a revision", async ({
  page,
  viewport,
}) => {
  const change =
    "Fix the disappearing parcel after undoing a pickup on level 1.";
  const acceptance = "The parcel reappears at its original tile.";
  const conversation = continueChangeRequest("", change);
  assert.ok(conversation && "question" in conversation);
  const task = continueChangeRequest(conversation.proposal, acceptance);
  assert.ok(task && "decision" in task);
  const draft = task.decision;
  const criterion = "Undo restores the move count.";
  const revision = `Add a criterion: ${criterion}`;
  const requests: unknown[] = [];
  let confirmed = false;
  await page.route("**/api/tasks", (route) =>
    route.fulfill({
      json: {
        mode: "live",
        tasks: confirmed
          ? [
              {
                id: "test-task",
                title: draft.title,
                stage: "Todo",
                readiness: "AI Ready",
              },
            ]
          : [],
      },
    }),
  );
  await page.setViewportSize({ width: viewport?.width ?? 390, height: 550 });
  await page.route("**/api/change-requests", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { active: false } });
    const body = route.request().postDataJSON() as Record<string, unknown>;
    requests.push(body);
    if (body["action"] === "confirm") {
      confirmed = true;
      return route.fulfill({
        json: { status: "saved", taskId: "test-task", readiness: "ai-ready" },
      });
    }
    if (body["action"] === "revise") {
      return route.fulfill({
        json: {
          ...draft,
          criteria: [...draft.criteria, criterion],
          draftToken: "revised-draft",
        },
      });
    }
    return route.fulfill({
      json: body["conversationToken"]
        ? { ...draft, draftToken: "initial-draft" }
        : {
            status: "follow-up",
            message: conversation.question,
            conversationToken: "conversation",
          },
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Suggest a change" }).click();
  const chat = page.getByRole("dialog", { name: "Suggest a change" });
  const input = chat.getByRole("textbox", { name: "Message" });
  await input.fill(change);
  await chat.getByRole("button", { name: "Send", exact: true }).click();
  await expect(chat.getByRole("log")).toContainText(conversation.question);
  await expect(chat.getByRole("button", { name: "Approve task" })).toHaveCount(
    0,
  );
  await input.fill(acceptance);
  await chat.getByRole("button", { name: "Send", exact: true }).click();

  const review = page.getByRole("dialog", { name: "Review your task" });
  await expect(review).toContainText(acceptance);
  await review.getByRole("button", { name: "Modify in chat" }).click();
  await expect(chat.getByRole("log")).toContainText(
    "What would you like to change in the draft?",
  );
  const revisionInput = chat.getByPlaceholder(revision);
  await expect(revisionInput).toBeInViewport();
  await revisionInput.fill(revision);
  await chat.getByRole("button", { name: "Send", exact: true }).click();
  await expect(review.getByText(criterion, { exact: true })).toBeVisible();
  expect(requests).toEqual([
    { action: "chat", message: change },
    { action: "chat", message: acceptance, conversationToken: "conversation" },
    { action: "revise", message: revision, draftToken: "initial-draft" },
  ]);

  const boardRefresh = page.waitForRequest(
    (request) => new URL(request.url()).pathname === "/api/tasks",
  );
  await review.getByRole("button", { name: "Approve task" }).click();
  const saved = page.getByRole("dialog", { name: "Task saved" });
  await expect(saved).toContainText("Your task is ready for the Dev Agent.");
  await boardRefresh;
  await saved.getByRole("button", { name: "Close" }).click();
  const board = page.getByRole("region", { name: "Taskboard" });
  await expect(
    board
      .locator('[data-stage="Todo"]')
      .getByRole("button", { name: draft.title }),
  ).toBeVisible();
  expect(requests.at(-1)).toEqual({
    action: "confirm",
    draftToken: "revised-draft",
  });
});

test("locks the request composer while another task is active", async ({
  page,
}) => {
  let active = true;
  await page.route("**/api/change-requests", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { active } });
  });
  await page.goto("/");
  await expect(
    page.getByRole("region", { name: "Delivery flow" }),
  ).toContainText("A change is in progress");
  const open = page.getByRole("button", { name: "Suggest a change" });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Suggest a change" });
  await expect(dialog.getByRole("status")).toHaveText(
    "A change is still in progress. We only process one task at a time.",
  );
  await expect(dialog.getByRole("textbox", { name: "Message" })).toBeDisabled();
  await expect(
    dialog.getByRole("button", { name: "Send", exact: true }),
  ).toBeDisabled();

  await dialog.getByRole("button", { name: "Close" }).click();
  active = false;
  await open.click();
  await expect(dialog.getByRole("textbox", { name: "Message" })).toBeEnabled();
  await expect(
    dialog.getByRole("button", { name: "Send", exact: true }),
  ).toBeEnabled();
});

test("shows the live intake steps, returns to waiting, and enforces the cooldown", async ({
  page,
  isMobile,
}) => {
  test.skip(
    isMobile,
    "The local dashboard shares one intake slot and cooldown.",
  );
  const availability = await page.request.get("/api/change-requests");
  expect(availability.ok()).toBeTruthy();
  await page.goto("/");
  const flow = page.getByRole("region", { name: "Delivery flow" });
  await expect(flow).toContainText("Waiting for a change request");
  await expect(flow).toContainText("Task Creation");
  await expect(flow).toContainText("Test");

  await page.getByRole("button", { name: "Suggest a change" }).click();
  const dialog = page.getByRole("dialog", { name: "Suggest a change" });
  const message = "Can you explain how the Big Bang works?";
  await dialog.getByRole("textbox", { name: "Message" }).fill(message);

  let unblock = () => {};
  const barrier = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  await page.route("**/api/change-requests", async (route) => {
    await barrier;
    await route.continue();
  });
  const response = page.waitForResponse(
    (reply) =>
      reply.url().endsWith("/api/change-requests") &&
      reply.request().method() === "POST",
  );
  const send = dialog.getByRole("button", { name: "Send", exact: true });
  await send.click();
  try {
    await expect(flow).toContainText("Analyzing a change request");
    await expect(send).toBeDisabled();
  } finally {
    unblock();
  }

  expect(await (await response).json()).toBe(false);
  await expect(dialog.getByRole("log")).toContainText(
    "You are not authorized for that request.",
  );
  await expect(
    dialog.getByRole("button", { name: "Approve task" }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(flow).toContainText("Waiting for a change request");
  await expect(flow).toContainText("Rejected");

  const repeated = await page.request.post("/api/change-requests", {
    data: { action: "chat", message },
  });
  expect(repeated.status()).toBe(429);
  const retryAfter = Number(repeated.headers()["retry-after"]);
  expect(retryAfter).toBeGreaterThan(0);
  expect(retryAfter).toBeLessThanOrEqual(60);

  const directDraft = await page.request.post("/api/change-requests", {
    data: {
      kind: "scoped-game-change",
      title: "Add undo",
      proposal: "Add undo for parcel pickups.",
      acceptance: "Undo restores the parcel to its original tile.",
    },
  });
  expect(directDraft.status()).toBe(400);
  expect(await directDraft.json()).toBe(false);
});

test("shows queued, working, and completed developer steps as the task advances", async ({
  page,
}) => {
  let stage = "Todo";
  await page.route("**/api/tasks/test-task", (route) =>
    route.fulfill({
      json: {
        id: "test-task",
        title: "Make the delivery dot cyan",
        stage,
        readiness: "AI Ready",
        criteria: ["The dot is cyan."],
        pullRequestUrl: "https://github.com/example/game/pull/7",
        history: [],
      },
    }),
  );
  await page.route(/\/api\/change-requests(?:\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        active: stage !== "Released",
        progress: {
          taskId: "test-task",
          stage,
          readiness: "ai-ready",
          hasPullRequest: ["Review", "Deploying", "Released"].includes(stage),
          dispatch: "queued",
          timings: {
            analysis: {
              start: "2026-01-01T00:00:00Z",
              end: "2026-01-01T00:00:58Z",
            },
            ...(stage === "Review" && {
              developer: {
                start: "2026-01-01T00:01:00Z",
                end: "2026-01-01T00:04:50Z",
              },
            }),
          },
        },
      },
    }),
  );
  await page.goto("/");
  const flow = page.getByRole("region", { name: "Delivery flow" });
  const developer = flow.locator('[data-step="developer"]');
  const pullRequest = flow
    .getByRole("listitem")
    .filter({ hasText: "Pull Request" });
  await expect(developer).toContainText("Queued");
  await expect(flow.getByText("Build", { exact: true })).toHaveCount(1);
  await expect(flow.locator('[data-step="analysis"] time')).toHaveText("58s");
  await expect(developer.locator(".flow-icons svg")).toHaveCount(1);
  await expect(pullRequest.locator(".actor-badge")).toHaveAttribute(
    "data-actor",
    "developer",
  );
  const codeReview = flow
    .getByRole("listitem")
    .filter({ hasText: "Code Review" });
  await expect(codeReview).toContainText("Idle");
  await developer.getByRole("button").click();
  const details = page.getByRole("dialog", {
    name: "Make the delivery dot cyan",
  });
  await expect(details).toContainText("The dot is cyan.");
  await details.getByRole("button", { name: "Close" }).click();

  stage = "Doing";
  await expect(developer).toContainText("In progress", { timeout: 7000 });
  await expect(developer).toHaveAttribute("aria-current", "step");

  stage = "Review";
  await expect(developer).toContainText("Completed", { timeout: 7000 });
  await expect(developer.locator("time")).toHaveText("3m50s");
  await expect(developer.locator(".flow-check")).toBeVisible();
  await expect(pullRequest.locator(".flow-check")).toBeVisible();
  await expect(flow.locator('[data-state="complete"] .flow-check')).toHaveCount(
    6,
  );
  await expect(codeReview).toContainText("Pending");
  await codeReview.getByRole("button").click();
  await expect(
    details.getByRole("link", { name: "Pull request" }),
  ).toHaveAttribute("href", "https://github.com/example/game/pull/7");
  await details.getByRole("button", { name: "Close" }).click();
  await expect(flow.getByRole("status")).toHaveText(
    "Pull request ready for code review",
  );

  stage = "Deploying";
  const release = flow.locator('[data-step="release"]');
  await expect(release).toContainText("Waiting for Vercel", { timeout: 7000 });
  await expect(release).toHaveAttribute("aria-current", "step");
  await expect(flow.locator('[data-step="merge"] .flow-check')).toBeVisible();

  stage = "Released";
  await expect(flow.getByRole("status")).toHaveText(
    "Change released. Waiting for a change request",
    { timeout: 7000 },
  );
  await expect(release.locator(".flow-check")).toBeVisible();
});

test("resumes the Developer Agent for the saved task", async ({ page }) => {
  const taskId = "d39c3ae9-f55a-4cd6-b842-815bc8fd0b1e";
  let claimed = false;
  let dispatches = 0;
  await page.route(/\/api\/change-requests(?:\?.*)?$/, (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({
      json: {
        active: true,
        progress: {
          taskId,
          stage: claimed ? "Doing" : "Todo",
          readiness: "ai-ready",
          hasPullRequest: false,
          dispatch: claimed ? null : "failed",
          canResumeDeveloper: !claimed,
        },
      },
    });
  });
  await page.route(`**/api/tasks/${taskId}/developer`, (route) => {
    expect(route.request().method()).toBe("POST");
    dispatches += 1;
    claimed = true;
    return route.fulfill({
      status: 202,
      json: { message: "Developer Agent queued." },
    });
  });

  await page.goto("/");
  const flow = page.getByRole("region", { name: "Delivery flow" });
  const resume = flow.getByRole("button", { name: "Resume Developer Agent" });
  await expect(resume).toBeEnabled();
  await resume.click();
  await expect(
    flow.getByText("Developer Agent is processing the task"),
  ).toBeVisible();
  await expect(resume).toHaveCount(0);
  expect(dispatches).toBe(1);
});

test("retries a stalled code review and opens verification links in its history", async ({
  page,
}) => {
  const taskId = "d39c3ae9-f55a-4cd6-b842-815bc8fd0b1e";
  const head = "a".repeat(40);
  const pull = "https://github.com/example/game/pull/7";
  let state = "waiting";
  let canRetry = false;
  await page.route("**/api/tasks/" + taskId, (route) =>
    route.fulfill({
      json: {
        id: taskId,
        title: "Change the delivery dot",
        stage: "Review",
        readiness: "AI Ready",
        criteria: [],
        pullRequestUrl: pull,
        history: [
          {
            id: "3",
            title: "Code review approved",
            actor: "reviewer",
            detail: "No blocking findings.",
            startedAt: "2026-12-08T09:02:00Z",
            endedAt: null,
            evidence: {
              label: "View code review",
              url: pull + "#pullrequestreview-80",
            },
          },
          {
            id: "2",
            title: "Draft pull request opened",
            actor: "developer",
            detail: "Draft published.",
            startedAt: "2026-12-08T09:00:00Z",
            endedAt: null,
            evidence: { label: "View pull request", url: pull },
          },
        ],
      },
    }),
  );
  await page.route(/\/api\/change-requests(?:\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        active: true,
        progress: {
          taskId,
          stage: "Review",
          readiness: "ai-ready",
          hasPullRequest: true,
          dispatch: "queued",
          codeReview: { head, status: state, canRetry },
        },
      },
    }),
  );
  await page.route(
    "**/api/tasks/" + taskId + "/code-review?head=" + head,
    (route) => {
      expect(route.request().method()).toBe("POST");
      state = "queued";
      canRetry = false;
      return route.fulfill({
        status: 202,
        json: { message: "Code review queued." },
      });
    },
  );
  await page.goto("/");
  const flow = page.getByRole("region", { name: "Delivery flow" });
  await expect(
    flow.getByText("Pull request ready for code review"),
  ).toBeVisible();
  const retry = flow.getByRole("button", { name: "Retry code review" });
  await expect(retry).toHaveCount(0);

  canRetry = true;
  await expect(retry).toBeVisible({ timeout: 7000 });
  await retry.click();
  await expect(flow.getByText("Code review queued.")).toBeVisible();
  await expect(retry).toHaveCount(0);

  state = "approved";
  await expect(
    flow.getByText("Code review passed. Waiting for QA", { exact: true }),
  ).toBeVisible({ timeout: 7000 });
  await flow.getByRole("button", { name: /Code Review.*Passed/ }).click();
  const dialog = page.getByRole("dialog", { name: "Change the delivery dot" });
  const reviewEvidence = dialog.getByRole("link", { name: "View code review" });
  await expect(reviewEvidence).toHaveAttribute(
    "href",
    pull + "#pullrequestreview-80",
  );
  await expect(reviewEvidence).toHaveAttribute("target", "_blank");
  const pullEvidence = dialog.getByRole("link", { name: "View pull request" });
  await expect(pullEvidence).toHaveAttribute("href", pull);
  await expect(pullEvidence).toHaveAttribute("target", "_blank");
  await page.context().route(pull, (route) => route.fulfill({ body: "PR" }));
  const popup = page.waitForEvent("popup");
  await dialog.getByRole("link", { name: "Pull request", exact: true }).click();
  await expect(await popup).toHaveURL(pull);
  await expect(dialog).toBeVisible();
});
