import type { BridgeFetch } from "../devintelligence/TestRunner.ts";
import type { MissionFileWorkspace } from "./MissionRunner.ts";

/**
 * Workspace de missão sobre um NEXORA Dev Core remoto (HTTP).
 * Permite a missão ler/escrever arquivos no mesmo lugar onde os comandos
 * rodam - com a toolchain real do servidor.
 */
export class DevCoreWorkspace implements MissionFileWorkspace {
  private readonly baseUrl: string;
  private readonly http: BridgeFetch;

  constructor(baseUrl: string, http: BridgeFetch) {
    this.baseUrl = baseUrl.trim().replace(/\/+$/, "");
    this.http = http;
  }

  private error(payload: unknown, status: number): Error {
    if (payload && typeof payload === "object") {
      const message = (payload as Record<string, unknown>).error;
      if (typeof message === "string" && message.trim()) return new Error(message.trim());
    }
    return new Error(`Dev Core respondeu HTTP ${status}.`);
  }

  async read(path: string): Promise<string> {
    const response = await this.http(
      `${this.baseUrl}/fs/read?path=${encodeURIComponent(path)}`,
      { method: "GET" }
    );
    const payload = await response.json() as { content?: unknown } | null;
    if (!response.ok) throw this.error(payload, response.status);
    return typeof payload?.content === "string" ? payload.content : "";
  }

  async write(path: string, content: string): Promise<void> {
    const response = await this.http(`${this.baseUrl}/fs/write`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, content })
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw this.error(payload, response.status);
    }
  }

  /** Lista os arquivos do workspace (não faz parte do contrato síncrono da missão). */
  async listFiles(): Promise<string[]> {
    const response = await this.http(`${this.baseUrl}/fs/list`, { method: "GET" });
    const payload = await response.json() as { files?: unknown } | null;
    if (!response.ok) throw this.error(payload, response.status);
    return Array.isArray(payload?.files)
      ? payload.files.filter((item): item is string => typeof item === "string")
      : [];
  }

  /** Puxa os arquivos de texto do Dev Core (para verificação e contexto). */
  async pullFiles(maxFiles = 250, maxCharsPerFile = 200_000): Promise<Record<string, string>> {
    const paths = (await this.listFiles()).slice(0, maxFiles);
    const files: Record<string, string> = {};
    for (const path of paths) {
      try {
        const content = await this.read(path);
        if (content.length <= maxCharsPerFile) files[path] = content;
      } catch {
        // arquivo removido ou binário
      }
    }
    return files;
  }
}
