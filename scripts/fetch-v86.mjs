#!/usr/bin/env node
/**
 * NEXORA — prepara o runtime do terminal Linux (v86) dentro da pasta public/.
 *
 * Copia o emulador v86 (lib + wasm) e baixa BIOS + imagem Linux do guest
 * para `public/nexora-linux/`, que o Vite inclui em `dist/` e o Capacitor
 * empacota dentro do APK.
 *
 * Uso: node scripts/fetch-v86.mjs
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";

const OUT = path.resolve(process.cwd(), "public/nexora-linux");
const V86_PKG = path.resolve(process.cwd(), "node_modules/v86/build");

const TO_COPY = [
  { from: path.join(V86_PKG, "libv86.js"), to: "libv86.js" },
  { from: path.join(V86_PKG, "v86.wasm"), to: "v86.wasm" },
  { from: path.join(V86_PKG, "v86-fallback.wasm"), to: "v86-fallback.wasm" },
  { from: path.join(path.dirname(V86_PKG), "LICENSE"), to: "LICENSE" }
];

const TO_DOWNLOAD = [
  { url: "https://raw.githubusercontent.com/copy/v86/master/bios/seabios.bin", to: "bios/seabios.bin", min: 1024 },
  { url: "https://raw.githubusercontent.com/copy/v86/master/bios/vgabios.bin", to: "bios/vgabios.bin", min: 1024 },
  { url: "https://i.copy.sh/buildroot-bzimage68.bin", to: "buildroot-bzimage68.bin", min: 1024 * 1024 }
];

/** Rede instável no CI: cada download é tentado várias vezes antes de falhar. */
const DOWNLOAD_ATTEMPTS = 4;

async function copyIf(src, dest, minBytes = 0) {
  const data = await fs.readFile(src);
  if (data.length < minBytes) throw new Error(`Arquivo fonte menor que mínimo: ${src} (${data.length} bytes)`);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, data);
  return data.length;
}

async function downloadIf(url, dest, minBytes = 0) {
  let lastError = new Error(`Download não tentado: ${url}`);
  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Download falhou (${res.status}) para ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < minBytes) throw new Error(`Download pequeno demais (${buf.length} bytes) de ${url}`);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, buf);
      return buf.length;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (attempt < DOWNLOAD_ATTEMPTS) {
        // Rede instável (CI): espera crescente antes de tentar de novo.
        console.warn(`[fetch-v86] Tentativa ${attempt}/${DOWNLOAD_ATTEMPTS} falhou em ${url}: ${lastError.message}`);
        await new Promise(resolve => setTimeout(resolve, attempt * 2000));
      }
    }
  }
  throw lastError;
}

async function main() {
  const sizes = [];
  for (const f of TO_COPY) sizes.push(`${f.to}=${(await copyIf(f.from, path.join(OUT, f.to))).toString()}B`);
  for (const f of TO_DOWNLOAD) sizes.push(`${f.to}=${(await downloadIf(f.url, path.join(OUT, f.to), f.min)).toString()}B`);

  console.log("[fetch-v86] Runtime Linux pronto em public/nexora-linux");
  for (const s of sizes) console.log(`[fetch-v86] ${s}`);
}

main().catch(error => {
  console.error("[fetch-v86] Falha ao preparar o runtime do Linux:", error instanceof Error ? error.message : error);
  process.exit(1);
});
