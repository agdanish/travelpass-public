import { defineConfig } from "@playwright/test";

/**
 * T7.3 - records the sandbox demo video (pnpm video:sandbox). Not part of the e2e suite.
 * 1920×1080 viewport (the app is scaled up via its rem-based CSS for legibility). Fresh node + database on port 4200.
 */
export default defineConfig({
  testDir: "pitch/video",
  timeout: 15 * 60_000,
  workers: 1,
  reporter: [["list"]],
  outputDir: "pitch/video/out",
  use: {
    baseURL: "http://localhost:4200",
    viewport: { width: 1920, height: 1080 },
    video: { mode: "on", size: { width: 1920, height: 1080 } },
    ...(process.env.PW_CHANNEL !== "bundled" ? { channel: "chrome" } : {}),
  },
  webServer: {
    command: "pnpm demo",
    url: "http://localhost:4200/health",
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      APPROVAL_MODE: "interactive",
      PORT: "4200",
      PUBLIC_BASE_URL: "http://localhost:4200",
      DATA_DIR: `pitch/video/out/db-${Date.now()}`,
    },
  },
});
