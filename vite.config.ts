import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Caminhos relativos são obrigatórios para o Electron carregar `dist/index.html` via file://
  base: "./",
  build: { outDir: "dist" }
});
