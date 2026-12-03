/**
 * JsonFileMemoryStore — ProjectMemory persistida em disco (Node).
 * Diretório `.nexora-memory` (gitignored). Nunca grava segredos
 * (a camada `ProjectMemory` redige e rejeita).
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import type { MemoryEntry, MemoryStore } from "../../src/devintelligence/types.ts";

export class JsonFileMemoryStore implements MemoryStore {
  private readonly file: string;
  constructor(file: string) { this.file = file; }

  async load(): Promise<MemoryEntry[]> {
    try {
      const raw = await fs.readFile(this.file, "utf-8");
      const parsed = JSON.parse(raw) as MemoryEntry[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async save(entries: MemoryEntry[]): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(entries, null, 2), { encoding: "utf-8", mode: 0o600 });
    await fs.rename(tmp, this.file);
  }
}
