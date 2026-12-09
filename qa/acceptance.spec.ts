import { execFileSync } from "node:child_process";
import { expect, test, type Locator } from "@playwright/test";
import { acceptancePlan, type MarkerColor } from "./acceptance-plan";

const raw: unknown = JSON.parse(process.env["QA_CRITERIA"] ?? "[]");
if (
  !Array.isArray(raw) ||
  !raw.every((item): item is string => typeof item === "string")
)
  throw new Error("QA requires approved acceptance criteria");

async function expectMarkerColor(mark: Locator, color: MarkerColor) {
  await expect(mark).toBeVisible();
  await expect
    .poll(
      () =>
        mark.evaluate((element, expected) => {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 1;
          const context = canvas.getContext("2d");
          if (!context) return false;
          context.fillStyle = getComputedStyle(element).color;
          context.fillRect(0, 0, 1, 1);
          const [red = 0, green = 0, blue = 0] = context.getImageData(
            0,
            0,
            1,
            1,
          ).data;
          if (expected === "hot pink")
            return red === 255 && green === 105 && blue === 180;
          if (expected === "cyan")
            return (
              green >= 90 &&
              green - red >= 55 &&
              blue - red >= 55 &&
              Math.abs(blue - green) <= 50
            );
          return (
            red >= 160 &&
            red - green >= 35 &&
            red - blue >= 15 &&
            blue - green >= 18
          );
        }, color),
      { message: `The marker's rendered color should be ${color}` },
    )
    .toBe(true);
}

function checkCourierOnlyChange() {
  const candidate = process.env["QA_CANDIDATE_DIRECTORY"];
  const base = process.env["QA_BASE_HEAD"];
  const head = process.env["QA_HEAD"];
  if (
    !candidate ||
    !base ||
    !head ||
    !/^[a-f0-9]{40}$/.test(base) ||
    !/^[a-f0-9]{40}$/.test(head)
  )
    throw new Error(
      "Courier scope verification requires the reviewed commit and its trusted base",
    );
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: candidate, encoding: "utf8" });
  const mergeBase = git("merge-base", base, head).trim();
  const style = "game/src/style.css";
  expect(
    git("diff", "--name-only", mergeBase, head, "--", "game/").trim(),
  ).toBe(style);
  const courierColor =
    /(?<=^\.courier \{\r?\n)  color: [^;{}\r\n]+;(?=\r?\n\})/m;
  const baseline = git("show", `${mergeBase}:${style}`);
  const reviewed = git("show", `${head}:${style}`);
  expect(baseline).toMatch(courierColor);
  expect(reviewed).toMatch(courierColor);
  expect(reviewed.replace(courierColor, "")).toBe(
    baseline.replace(courierColor, ""),
  );
}

for (const { number, criterion, check } of acceptancePlan(raw)) {
  if (!check) continue;
  test(`acceptance criterion ${number}: ${criterion}`, async ({ page }) => {
    await page.goto("/");
    const game = page.frameLocator('iframe[title="Play Pocket Courier"]');
    if (check.kind === "gameplay" && check.marker !== "Courier") {
      const marker = game.getByLabel(check.marker, { exact: true });
      await expectMarkerColor(marker, check.color);
      await game.getByRole("button", { name: "Dark theme" }).click();
      await expectMarkerColor(marker, check.color);
      return;
    }
    const courier = game.getByLabel("Courier", { exact: true });

    if (check.kind === "ui") {
      await expectMarkerColor(courier, check.color);
      await game.getByRole("button", { name: "Dark theme" }).click();
      await expectMarkerColor(courier, check.color);
      await game.getByRole("button", { name: "Reset" }).click();
      await expectMarkerColor(courier, check.color);
      return;
    }

    if (check.kind === "courier-only") checkCourierOnlyChange();

    const parcel = game.getByLabel("Parcel", { exact: true });
    const move = (direction: "up" | "down" | "right") =>
      game.getByRole("button", { name: `Move ${direction}` }).click();
    if (check.kind === "gameplay")
      await expectMarkerColor(courier, check.color);
    await expect(courier).toHaveText("●");
    await move("up");
    await expect(parcel).toBeVisible();
    await expect(
      game.getByText("12 moves left. Find the parcel."),
    ).toBeVisible();
    await move("down");
    await move("down");
    await move("right");
    await expect(courier).toHaveText("◈");
    await expect(parcel).toHaveCount(0);
    if (check.kind === "gameplay") {
      await expectMarkerColor(courier, check.color);
      await game.getByRole("button", { name: "Dark theme" }).click();
      await expectMarkerColor(courier, check.color);
      return;
    }
    await expect(
      game.getByText("9 moves left. Head to the drop-off."),
    ).toBeVisible();
    await move("down");
    await move("right");
    await move("right");
    await expect(
      game.getByText("Delivered in 6 moves. Best: 6."),
    ).toBeVisible();
    await expect(game.getByRole("button", { name: /^Level 2/ })).toBeEnabled();
    await game.getByRole("button", { name: "Reset" }).click();
    await expect(courier).toHaveText("●");
    await expect(parcel).toBeVisible();
    await expect(
      game.getByText("12 moves left. Find the parcel."),
    ).toBeVisible();
  });
}
