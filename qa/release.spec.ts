import { expect, test } from "@playwright/test";

test("the released game serves the expected commit and completes a delivery", async ({
  page,
}) => {
  const commit = process.env["RELEASE_MERGE_SHA"];
  const version = await page.request.get(`/release.json?commit=${commit}`);
  expect(version.ok()).toBe(true);
  expect(await version.json()).toEqual({ commit });
  await page.goto("/");
  const grid = page.getByLabel("Puzzle grid");
  await expect(grid).toBeVisible();
  for (const key of [
    "ArrowDown",
    "ArrowDown",
    "ArrowRight",
    "ArrowDown",
    "ArrowRight",
    "ArrowRight",
  ])
    await grid.press(key);
  await expect(page.getByRole("status")).toHaveText(
    "Delivered in 6 moves. Best: 6.",
  );
});
