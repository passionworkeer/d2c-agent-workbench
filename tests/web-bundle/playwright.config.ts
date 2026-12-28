import { defineConfig } from "@playwright/test";

const base = process.env.D2C_TEST_SUBPATH === "1" ? "/workbench/" : "/";
const baseURL = "http://127.0.0.1:4481" + base;

// Exercise Vite's real hashed chunks, not the development module graph.
export default defineConfig({
  testDir: ".",
  workers: 1,
  use: { baseURL, trace: "retain-on-failure" },
  webServer: {
    command: "pnpm --filter @d2c/web exec vite preview --host 127.0.0.1 --port 4481 --strictPort --base " + base,
    url: baseURL,
    reuseExistingServer: false,
  },
});
