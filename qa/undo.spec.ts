import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { parcelFailure } from "./fixtures/undo.ts";

const origin = "https://pocket-courier.test";

test("undoing a pickup restores the parcel, position, and move count", async ({
  context,
  page,
  isMobile,
}) => {
  const build = process.env["QA_UNDO_BUILD_DIR"];
  if (!build) {
    throw new Error("Run the undo test through pnpm demo:undo");
  }

  const browser = context.browser();
  await test.info().attach("candidate", {
    contentType: "application/json",
    body: JSON.stringify({
      head: process.env["QA_UNDO_HEAD"],
      browser: browser?.browserType().name(),
      browserVersion: browser?.version(),
      viewport: page.viewportSize(),
    }),
  });

  await context.addInitScript(() => {
    window.localStorage.setItem(
      "pocket-courier/save",
      JSON.stringify({
        version: 1,
        unlockedLevel: 2,
        bestMoves: {},
        theme: "light",
      }),
    );
  });

  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      await route.abort();
    } else if (url.pathname === "/") {
      await route.fulfill({ path: join(build, "index.html") });
    } else if (/^\/assets\/[a-zA-Z0-9][\w.-]*\.(js|css)$/.test(url.pathname)) {
      await route.fulfill({ path: join(build, url.pathname.slice(1)) });
    } else {
      await route.abort();
    }
  });

  await page.goto(origin);
  const board = page.getByLabel("Puzzle grid");
  const tiles = board.locator(".tile");
  const parcelTile = tiles.nth(11);
  const previousTile = tiles.nth(10);
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect(parcelTile).toHaveAttribute("aria-label", "Parcel");
  await expect(undo).toBeDisabled();

  if (isMobile) {
    await page.getByRole("button", { name: "Move down" }).tap();
    await page.getByRole("button", { name: "Move down" }).tap();
    await page.getByRole("button", { name: "Move right" }).tap();
  } else {
    await board.press("ArrowDown");
    await board.press("ArrowDown");
    await board.press("ArrowRight");
  }

  await expect(parcelTile).toHaveAttribute("aria-label", "Courier");
  await expect(page.getByRole("status")).toContainText("9 moves left.");

  if (isMobile) {
    await undo.tap();
  } else {
    await board.press("z");
  }

  await expect(previousTile).toHaveAttribute("aria-label", "Courier");
  await expect(page.getByRole("status")).toContainText("10 moves left.");
  await expect(parcelTile, parcelFailure).toHaveAttribute(
    "aria-label",
    "Parcel",
    { timeout: 1500 },
  );
  await expect(undo).toBeDisabled();

  await page.getByRole("button", { name: "Move right" }).click();
  await expect(undo).toBeEnabled();
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(undo).toBeDisabled();
  await page.getByRole("button", { name: "Move down" }).click();
  await expect(undo).toBeEnabled();
  await page.getByRole("button", { name: /^Level 2/ }).click();
  await expect(undo).toBeDisabled();
});
