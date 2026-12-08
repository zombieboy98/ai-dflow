import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "undo.spec.ts",
  forbidOnly: true,
  retries: 0,
  use: {
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    ...(process.env["PLAYWRIGHT_CHANNEL"]
      ? { channel: process.env["PLAYWRIGHT_CHANNEL"] }
      : {}),
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});
