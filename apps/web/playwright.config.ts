import { defineConfig, devices } from "@playwright/test";

// The browser tests run against a production build (next build, then next start) on their own port
// and their own build folder, so they are steady and your dev server on 3010 is left alone.
// Set E2E_DEV=1 to run against the dev server on 3010 instead.
const dev = process.env.E2E_DEV === "1";
const port = dev ? 3010 : 3012;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "on-first-retry",
    // A failure leaves a picture to look at (test-results/, not committed).
    screenshot: "only-on-failure",
  },
  projects: [{ name: "mobile", use: { ...devices["Pixel 5"] } }],
  webServer: {
    command: dev ? "npm run dev" : "npm run build && npm run start:e2e",
    url: `http://localhost:${port}`,
    // A leftover server could be an old build, so only the dev server is ever reused.
    reuseExistingServer: dev,
    timeout: 300_000,
    env: {
      NEXT_PUBLIC_API_MODE: process.env.NEXT_PUBLIC_API_MODE ?? "mock",
      NEXT_DIST_DIR: dev ? ".next" : ".next-e2e",
      NODE_OPTIONS: process.env.NODE_OPTIONS ?? "--max-old-space-size=2048",
    },
  },
});
