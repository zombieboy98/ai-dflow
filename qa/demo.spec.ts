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
