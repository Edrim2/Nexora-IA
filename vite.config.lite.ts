import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// Build "Nexora Lite": um ÚNICO index.html com JS, CSS e fontes embutidos.
//
// Objetivo: abrir direto no navegador de qualquer PC (ou camada de emulação)
// sem instalar nada. Diferente do build normal, os assets públicos da VM
// Linux (~14 MB em public/nexora-linux) NÃO são copiados: o terminal Linux
// embutido depende desses arquivos e fica fora do Lite; chat, Code web,
// preview de jogos e todo o resto do bundle continuam funcionando.
const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8")
) as { version: string };

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version)
  },
  base: "./",
  publicDir: false,
  build: {
    outDir: "dist-lite",
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 100_000_000,
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
        manualChunks: undefined
      }
    }
  }
});
