import { defineConfig } from "@playwright/test";

/** E2E against the sandbox (pnpm demo). Uses the system Chrome when available. */
export default defineConfig({
  testDir: "e2e",
  // The browser-demo spec runs only against the Pages bundle (playwright.ui.config.ts, project "demo").
  testIgnore: ["demo.spec.ts"],
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  outputDir: "e2e/artifacts",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:4100",
    viewport: { width: 1440, height: 900 },
    // PW_EXECUTABLE_PATH: a preinstalled Chromium whose revision differs from this Playwright's bundled one (CI containers).
    ...(process.env.PW_EXECUTABLE_PATH
      ? { launchOptions: { executablePath: process.env.PW_EXECUTABLE_PATH } }
      : process.env.PW_CHANNEL !== "bundled"
        ? { channel: "chrome" }
        : {}),
  },
  // A fresh node + database per run (port 4100), so earlier runs cannot trip STRUCTURING.
  webServer: {
    command: process.platform === "win32" ? "pnpm.cmd demo" : "pnpm demo",
    url: "http://localhost:4100/health",
    reuseExistingServer: false,
    timeout: 180_000,
    // Show the sandbox's startup progress in CI logs, so a slow or stuck start is diagnosable.
    stdout: "pipe",
    stderr: "pipe",
    env: {
      APPROVAL_MODE: "interactive",
      PORT: "4100",
      PUBLIC_BASE_URL: "http://localhost:4100",
      DATA_DIR: `e2e/artifacts/db-${Date.now()}`,
    },
  },
});
