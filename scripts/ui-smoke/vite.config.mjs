import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Bundle IIFE do app para o smoke test rodar em jsdom (sem navegador).
export default defineConfig({
  root: process.cwd(),
  plugins: [react()],
  build: {
    outDir: "scripts/ui-smoke/dist",
    emptyOutDir: true,
    lib: { entry: "scripts/ui-smoke/entry.tsx", formats: ["iife"], name: "NexoraUI", fileName: () => "bundle.js" },
    minify: false
  }
});
