import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./qa",
  testMatch: "**/*.spec.ts",
  testIgnore: [
    "**/undo.spec.ts",
    "**/acceptance.spec.ts",
    "**/release.spec.ts",
  ],
  outputDir: "test-results/dashboard",
  forbidOnly: Boolean(process.env["CI"]),
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:3000",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    ...(process.env["PLAYWRIGHT_CHANNEL"]
      ? { channel: process.env["PLAYWRIGHT_CHANNEL"] }
      : {}),
  },
  webServer: {
    command: "pnpm dev",
    url: "http://127.0.0.1:3000",
    env: {
      DATABASE_URL: "",
      OPEN_ROUTER_KEY: "",
      OPENAI_API_KEY: "",
      INTAKE_RESPONSES_URL: "",
    },
    reuseExistingServer: false,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});
