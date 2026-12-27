import { defineConfig } from "@playwright/test";
import "dotenv/config";
const origin = process.env.ORIGIN || "http://localhost:5173";
if (
  process.env.NODE_ENV !== "test" ||
  !new URL(process.env.DATABASE_URL!).pathname.endsWith("_test")
)
  throw Error("Disposable database required");
const api = "http://127.0.0.1:" + (process.env.PORT || 3000);
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 65000,
  expect: { timeout: 10000 },
  workers: 1,
  outputDir: process.env.RESULTS
    ? process.env.RESULTS + "/e2e"
    : "test-results",
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        channel: process.platform === "win32" ? "msedge" : undefined,
      },
    },
    { name: "firefox", use: { browserName: "firefox" } },
  ],
  use: { baseURL: origin },
  webServer: [
    { command: "node --import tsx apps/api/main.ts", url: api + "/ready" },
    {
      command:
        "node node_modules/vite/bin/vite.js apps/web --strictPort --port " +
        new URL(origin).port,
      url: origin,
    },
    {
      command: "node --import tsx apps/worker/main.ts",
      wait: { stdout: /worker online/ },
    },
  ],
});
