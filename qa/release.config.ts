import { defineConfig, devices } from "@playwright/test";
import { productionOrigin } from "../scripts/release/site";

export default defineConfig({
  testDir: ".",
  testMatch: "release.spec.ts",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: productionOrigin(process.env["GAME_ORIGIN"] ?? ""),
    trace: "retain-on-failure",
  },
});
