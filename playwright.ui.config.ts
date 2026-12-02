import { defineConfig } from "@playwright/test";

/**
 * UI-only e2e: no anvil and no node service. `pnpm test:e2e:ui` runs the specs that need only the browser:
 *  - dev          the Vite dev server (3100, or UI_DEV_PORT), its /api proxied to the fixture API
 *  - live-build   the production bundle served by the design fixture server (4000: canned API, nothing real)
 *  - static       the GitHub Pages bundle (4010) with a recorded proof.json
 * The sandbox specs (ui.spec.ts) need the real node service and stay in playwright.config.ts.
 */
const channel = process.env.PW_EXECUTABLE_PATH
  ? { launchOptions: { executablePath: process.env.PW_EXECUTABLE_PATH } }
  : process.env.PW_CHANNEL !== "bundled"
    ? { channel: "chrome" as const }
    : {};

/** The dev server's port. Not 3000: Docker and other dev servers often hold it, and a reused server there is the wrong app. */
const DEV_PORT = process.env.UI_DEV_PORT ?? "3100";
/** The static build's port (UI_STATIC_PORT): another free port when 4010 is taken by a different checkout. */
const STATIC_PORT = process.env.UI_STATIC_PORT ?? "4010";

/**
 * UI_SERVERS=static (comma-separated: static, dev, live-build) starts only those servers, so one project can run without the
 * others' fixed ports (the live-build fixture holds 4000). Unset, all three start, as before.
 */
const ONLY = process.env.UI_SERVERS?.split(",").map((s) => s.trim());
const SERVERS = [
  {
    project: "live-build",
    command: "pnpm web:build && node docs/design/preview/server.mjs 4000",
    url: "http://localhost:4000/health",
    reuseExistingServer: true,
    timeout: 180_000,
  },
  {
    project: "static",
    command: `node e2e/support/static-site.mjs ${STATIC_PORT}`,
    url: `http://localhost:${STATIC_PORT}/`,
    reuseExistingServer: true,
    timeout: 180_000,
  },
  {
    project: "dev",
    command: `pnpm web:dev --port ${DEV_PORT} --strictPort`,
    url: `http://localhost:${DEV_PORT}/`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
];

export default defineConfig({
  testDir: "e2e",
  testIgnore: ["ui.spec.ts"],
  timeout: 600_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  outputDir: "e2e/artifacts",
  use: { viewport: { width: 1440, height: 900 }, actionTimeout: 15_000, ...channel },
  projects: [
    { name: "static", use: { baseURL: `http://localhost:${STATIC_PORT}` } },
    { name: "dev", use: { baseURL: `http://localhost:${DEV_PORT}` } },
    { name: "live-build", use: { baseURL: "http://localhost:4000" } },
  ],
  webServer: SERVERS.filter((w) => !ONLY || ONLY.includes(w.project)).map(({ project: _project, ...w }) => w),
});
