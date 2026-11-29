import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.ONRAILS_BROWSER_URL;
if (!baseURL) {
  throw new Error(
    "Run pnpm test:browser so the suite builds and serves an isolated site.",
  );
}

export default defineConfig({
  testDir: "./e2e",
  outputDir: process.env.ONRAILS_BROWSER_OUTPUT,
  forbidOnly: true,
  reporter: "list",
  use: {
    baseURL,
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
});
