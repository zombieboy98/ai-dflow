import { expect, test, type Locator } from "@playwright/test";
import { acceptancePlan } from "./acceptance-plan";

const raw: unknown = JSON.parse(process.env["QA_CRITERIA"] ?? "[]");
if (
  !Array.isArray(raw) ||
  !raw.every((item): item is string => typeof item === "string")
)
  throw new Error("QA requires approved acceptance criteria");

async function expectPink(mark: Locator) {
  await expect(mark).toBeVisible();
  await expect
    .poll(
      () =>
        mark.evaluate((element) => {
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
          return (
            red >= 160 &&
            red - green >= 35 &&
            red - blue >= 15 &&
            blue - green >= 18
          );
        }),
      { message: "The courier's rendered color should be pink" },
    )
    .toBe(true);
}

for (const { number, check } of acceptancePlan(raw)) {
  if (!check) continue;
  test(`acceptance criterion ${number}: courier color in ${check}`, async ({
    page,
  }) => {
    await page.goto("/");
    const game = page.frameLocator('iframe[title="Play Pocket Courier"]');
    const courier = game.getByLabel("Courier", { exact: true });
    await expectPink(courier);
    if (check === "gameplay") {
      await game.getByRole("button", { name: "Move down" }).click();
      await game.getByRole("button", { name: "Move down" }).click();
      await game.getByRole("button", { name: "Move right" }).click();
      await expect(courier).toHaveText("◈");
      await expectPink(courier);
    } else {
      await game.getByRole("button", { name: "Dark theme" }).click();
      await expectPink(courier);
      await game.getByRole("button", { name: "Reset" }).click();
      await expectPink(courier);
    }
  });
}
