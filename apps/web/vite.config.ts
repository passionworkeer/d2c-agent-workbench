import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // Retry a failed native import against this build's hashed filename.
  build: { manifest: "bundle-manifest.json" },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8787",
    },
    // 允许 web 应用 import repo 根目录的 examples/figma-bundles/* fixture。
    fs: {
      allow: ["..", "../.."],
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test-setup.ts",
  },
});
