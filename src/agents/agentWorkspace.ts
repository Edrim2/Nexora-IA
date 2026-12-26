// Workspace local do agente de código: arquivos de texto pequenos guardados
// no dispositivo (localStorage), separados dos projetos do Studio.

import { assertWritablePath, normalizePath } from "../devintelligence/paths.ts";

export const AGENT_WORKSPACE_KEY = "nexora.agents.workspace.v1";
export const MAX_AGENT_FILES = 80;
export const MAX_AGENT_FILE_CHARS = 100_000;
export const MAX_AGENT_WORKSPACE_CHARS = 600_000;

export interface AgentWorkspaceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const fallbackData = new Map<string, string>();

function fallbackStorage(): AgentWorkspaceStorage {
  return {
    getItem: key => fallbackData.get(key) ?? null,
    setItem: (key, value) => { fallbackData.set(key, value); },
    removeItem: key => { fallbackData.delete(key); }
  };
}

function defaultStorage(): AgentWorkspaceStorage {
  const ls = (globalThis as { localStorage?: AgentWorkspaceStorage }).localStorage;
  return ls ?? fallbackStorage();
}

export class AgentWorkspace {
  private readonly storage: AgentWorkspaceStorage;
  private files: Record<string, string> = {};

  constructor(storage?: AgentWorkspaceStorage) {
    this.storage = storage ?? defaultStorage();
    this.files = this.load();
  }

  private load(): Record<string, string> {
    try {
      const raw = this.storage.getItem(AGENT_WORKSPACE_KEY);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const clean: Record<string, string> = {};
      let count = 0;
      let total = 0;
      for (const [rawPath, content] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof content !== "string") continue;
        try {
          const path = normalizePath(rawPath);
          if (!path) continue;
          assertWritablePath(path);
          if (content.length > MAX_AGENT_FILE_CHARS) continue;
          if (count >= MAX_AGENT_FILES || total + content.length > MAX_AGENT_WORKSPACE_CHARS) continue;
          clean[path] = content;
          count += 1;
          total += content.length;
        } catch {
          // entrada inválida: ignora
        }
      }
      return clean;
    } catch {
      return {};
    }
  }

  private persist(): void {
    try {
      this.storage.setItem(AGENT_WORKSPACE_KEY, JSON.stringify(this.files));
    } catch {
      throw new Error("Não foi possível salvar o workspace do agente (armazenamento cheio).");
    }
  }

  private totalChars(): number {
    return Object.values(this.files).reduce((sum, content) => sum + content.length, 0);
  }

  list(): Array<{ path: string; chars: number }> {
    return Object.keys(this.files)
      .sort()
      .map(path => ({ path, chars: this.files[path].length }));
  }

  all(): Record<string, string> {
    return { ...this.files };
  }

  read(inputPath: string): string {
    const path = normalizePath(inputPath);
    if (!path) throw new Error("Informe o caminho do arquivo.");
    if (!(path in this.files)) throw new Error(`Arquivo não encontrado no workspace do agente: ${path}`);
    return this.files[path];
  }

  write(inputPath: string, content: string): string {
    const path = normalizePath(inputPath);
    if (!path) throw new Error("Informe o caminho do arquivo.");
    assertWritablePath(path);
    if (typeof content !== "string") throw new Error("Conteúdo do arquivo deve ser texto.");
    if (content.includes("\u0000")) throw new Error("Conteúdo binário não é suportado no workspace do agente.");
    if (content.length > MAX_AGENT_FILE_CHARS) {
      throw new Error(`Arquivo grande demais (${content.length} caracteres; máximo ${MAX_AGENT_FILE_CHARS}).`);
    }
    const exists = path in this.files;
    if (!exists && Object.keys(this.files).length >= MAX_AGENT_FILES) {
      throw new Error(`Limite de ${MAX_AGENT_FILES} arquivos no workspace do agente.`);
    }
    const previous = exists ? this.files[path].length : 0;
    const nextTotal = this.totalChars() - previous + content.length;
    if (nextTotal > MAX_AGENT_WORKSPACE_CHARS) {
      throw new Error(`Workspace do agente cheio (máximo ${MAX_AGENT_WORKSPACE_CHARS} caracteres somados).`);
    }
    const before = JSON.stringify(this.files);
    this.files = { ...this.files, [path]: content };
    try {
      this.persist();
    } catch (error) {
      try { this.files = JSON.parse(before) as Record<string, string>; } catch { /* mantém */ }
      throw error;
    }
    return path;
  }

  /** Traz de volta arquivos de texto lidos do terminal, respeitando limites. */
  mergeFromVm(files: Record<string, string>): number {
    let merged = 0;
    for (const [rawPath, content] of Object.entries(files)) {
      if (typeof content !== "string" || content.includes("\u0000")) continue;
      if (content.length > MAX_AGENT_FILE_CHARS) continue;
      let path: string;
      try {
        path = normalizePath(rawPath);
        if (!path) continue;
        assertWritablePath(path);
      } catch {
        continue;
      }
      const exists = path in this.files;
      if (!exists && Object.keys(this.files).length >= MAX_AGENT_FILES) continue;
      const previous = exists ? this.files[path].length : 0;
      if (this.totalChars() - previous + content.length > MAX_AGENT_WORKSPACE_CHARS) continue;
      if (this.files[path] === content) continue;
      this.files = { ...this.files, [path]: content };
      merged += 1;
    }
    if (merged > 0) {
      try { this.persist(); } catch { /* melhor esforço */ }
    }
    return merged;
  }

  clear(): void {
    this.files = {};
    try { this.storage.removeItem(AGENT_WORKSPACE_KEY); } catch { /* ignorado */ }
  }
}
