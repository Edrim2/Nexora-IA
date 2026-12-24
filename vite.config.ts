import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Porta adaptada (Sprints 1-6): versão única vinda do package.json,
// injetada como __APP_VERSION__ (src/version.ts -> RuntimeConfig).
const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf-8")
) as { version: string };

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version)
  },
  // Caminhos relativos são obrigatórios para o Electron carregar `dist/index.html` via file://
  base: "./",
  build: { outDir: "dist" }
});
