import { defineConfig } from "vite";

export default defineConfig({
  base: "/__ledger_android__/",
  build: { target: "chrome100" }
});
