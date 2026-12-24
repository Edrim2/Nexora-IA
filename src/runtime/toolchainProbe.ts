/**
 * Sonda de toolchain: descobre qual ambiente de execução real está disponível
 * e informa com honestidade o que falta (sem fingir capacidade).
 *
 * - Dev Core (Node real, via VPS/PC ou Termux+PRoot no próprio celular)
 * - VM Linux embutida (BusyBox: sem npm/pip/compilador)
 * - WebContainer/vivari (WASM): exige SharedArrayBuffer + crossOriginIsolated,
 *   indisponível no WebView padrão do Capacitor sem plugin nativo de headers.
 */
import { appFetch } from "../app/capacitorFetch.ts";

export interface ToolchainStatus {
  mode: "dev-core" | "embedded-vm";
  url: string;
  root: string;
  version: string;
  webContainerCapable: boolean;
  note: string;
}

export async function resolveDevCoreUrl(): Promise<string> {
  const saved = (() => {
    try { return localStorage.getItem("nexora.devcore.url") ?? ""; } catch { return ""; }
  })().trim();
  if (saved) return saved;

  const local = "http://127.0.0.1:9932";
  try {
    const response = await appFetch(`${local}/health`);
    if (response.ok) return local;
  } catch {
    // sem Dev Core local
  }
  return "";
}

export function webContainerCapable(): boolean {
  return typeof SharedArrayBuffer !== "undefined" && globalThis.crossOriginIsolated === true;
}

export async function probeToolchain(url?: string): Promise<ToolchainStatus> {
  const target = url ?? await resolveDevCoreUrl();
  const webContainer = webContainerCapable();

  if (target) {
    try {
      const response = await appFetch(`${target.replace(/\/+$/, "")}/health`);
      if (response.ok) {
        const body = typeof response.text === "string"
          ? JSON.parse(response.text) as { root?: unknown; version?: unknown; name?: unknown }
          : {};
        return {
          mode: "dev-core",
          url: target,
          root: typeof body.root === "string" ? body.root : "",
          version: typeof body.version === "string" ? body.version : "",
          webContainerCapable: webContainer,
          note: "Toolchain real (Node/Python/testes de verdade) no mesmo lugar onde a missão escreve."
        };
      }
    } catch {
      // cai para o modo embutido
    }
  }

  return {
    mode: "embedded-vm",
    url: "",
    root: "/workspace",
    version: "",
    webContainerCapable: webContainer,
    note: webContainer
      ? "VM BusyBox embutida (sem toolchain completa); WebContainer disponível neste WebView."
      : "VM BusyBox embutida (sem npm/pip/compilador). Para testes reais no celular, veja scripts/android-devcore-termux.sh."
  };
}

export function describeToolchain(status: ToolchainStatus): string {
  if (status.mode === "dev-core") {
    return `Dev Core: ativo (${status.url}${status.root ? ` · ${status.root}` : ""}) — toolchain real`;
  }
  return `Dev Core: ausente — ${status.note}`;
}
