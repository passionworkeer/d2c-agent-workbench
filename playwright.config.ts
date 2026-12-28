import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  // 生产闭环测试会真实安装/构建并起 preview 服务，与 demo 测试并发时会拖垮共享的
  // dev 服务（实测 2 workers 下 3 条 demo 用例必挂）；demo 全量仅 ~10s，串行无感。
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:5173",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Preview compilation may finish after the API starts. Wait for both
  // endpoints and keep the test isolated from existing development sessions.
  webServer: [
    {
      command: "pnpm --filter @d2c/server dev",
      url: "http://127.0.0.1:8787/api/health",
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: "pnpm --filter @d2c/web dev --strictPort",
      url: "http://127.0.0.1:5173",
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
