import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Mesma versão injetada pelo vite.config.ts principal.
const pkg = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf-8")
);

// Bundle IIFE do app para o smoke test rodar em jsdom (sem navegador).
export default defineConfig({
  root: process.cwd(),
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version)
  },
  build: {
    outDir: "scripts/ui-smoke/dist",
    emptyOutDir: true,
    lib: { entry: "scripts/ui-smoke/entry.tsx", formats: ["iife"], name: "NexoraUI", fileName: () => "bundle.js" },
    minify: false
  }
});
