import { defineConfig } from "vite";

export default defineConfig({
  server: { proxy: { "/api": process.env.LEDGER_API_ORIGIN || "http://localhost:5000" } },
  esbuild: { jsx: "automatic" }
});
