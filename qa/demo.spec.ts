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
  await expect(dialog.getByText("QA failed", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: /Redesign the save format/ }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Needs Engineer Approval",
  );
});

test("shows the live intake steps, returns to waiting, and enforces the cooldown", async ({
  page,
  isMobile,
}) => {
  test.skip(
    isMobile,
    "The local dashboard shares one intake slot and cooldown.",
  );
  await page.goto("/");
  const flow = page.getByRole("region", { name: "Delivery flow" });
  await expect(flow).toContainText("Waiting for a change request");
  await expect(flow).toContainText("Task creation");
  await expect(flow).toContainText("QA");

  await page.getByRole("button", { name: "Suggest a change" }).click();
  const dialog = page.getByRole("dialog", { name: "Suggest a change" });
  const draft = {
    kind: "scoped-game-change",
    title: "Write a poem",
    proposal: "Write a poem about the moon.",
    acceptance: "The poem has four lines.",
  };

  await dialog.getByLabel("Title").fill(draft.title);
  await dialog.getByLabel("What should change?").fill(draft.proposal);
  await dialog.getByLabel("How can we tell it works?").fill(draft.acceptance);
  let unblock = () => {};
  const barrier = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  await page.route("**/api/change-requests", async (route) => {
    await barrier;
    await route.continue();
  });
  await dialog.getByRole("button", { name: "Check request" }).click();
  try {
    await expect(flow).toContainText("Analyzing a change request");
    await expect(
      dialog.getByRole("button", { name: "Checking…" }),
    ).toBeDisabled();
  } finally {
    unblock();
  }

  await expect(dialog).toContainText("That is outside my context");
  await expect(dialog).toContainText(
    "needs to identify a Pocket Courier behavior",
  );
  await expect(
    dialog.getByRole("link", { name: "Continue to GitHub" }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(flow).toContainText("Waiting for a change request");
  await expect(flow).toContainText("Ended");

  const repeated = await page.request.post("/api/change-requests", {
    data: draft,
  });
  expect(repeated.status()).toBe(429);
  const retryAfter = Number(repeated.headers()["retry-after"]);
  expect(retryAfter).toBeGreaterThan(0);
  expect(retryAfter).toBeLessThanOrEqual(60);
});
