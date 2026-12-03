import { containsSecret, redactSecrets } from "./secrets.ts";
import type { MemoryEntry, MemoryKind, MemoryStore } from "./types.ts";

/**
 * ProjectMemory: memória persistente por projeto.
 *
 * NUNCA guarda tokens, chaves ou segredos. Tudo passa por `redactSecrets`
 * e entradas que ainda contenham segredos são rejeitadas.
 */

export class MemoryMemoryStore implements MemoryStore {
  private entries: MemoryEntry[];
  constructor(entries: MemoryEntry[] = []) { this.entries = [...entries]; }
  async load(): Promise<MemoryEntry[]> { return [...this.entries]; }
  async save(entries: MemoryEntry[]): Promise<void> { this.entries = [...entries]; }
}

/** Persiste em `localStorage` (app) com fallback seguro. */
export class LocalStorageMemoryStore implements MemoryStore {
  private readonly key: string;
  constructor(key: string) { this.key = key; }

  async load(): Promise<MemoryEntry[]> {
    try {
      const raw = globalThis.localStorage?.getItem(this.key);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as MemoryEntry[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async save(entries: MemoryEntry[]): Promise<void> {
    try {
      globalThis.localStorage?.setItem(this.key, JSON.stringify(entries));
    } catch {
      // Sem armazenamento: não finge que salvou.
    }
  }
}

let memoryCounter = 0;

export class ProjectMemory {
  private entries: MemoryEntry[] = [];
  private loaded = false;

  private readonly project: string;
  private readonly store: MemoryStore;

  constructor(project: string, store: MemoryStore = new MemoryMemoryStore()) {
    this.project = project;
    this.store = store;
  }

  async init(): Promise<void> {
    if (this.loaded) return;
    const all = await this.store.load();
    this.entries = all.filter(entry => entry.project === this.project);
    this.loaded = true;
  }

  async remember(
    kind: MemoryKind,
    text: string,
    options: { tags?: string[]; data?: Record<string, unknown> } = {}
  ): Promise<MemoryEntry> {
    await this.init();

    if (typeof text !== "string" || text.trim().length === 0) {
      throw new Error("Memória vazia não é registrada.");
    }
    if (containsSecret(text)) {
      throw new Error("Recusado: conteúdo parece conter segredo. Nada foi gravado.");
    }

    const safeData = sanitizeData(options.data);
    const entry: MemoryEntry = {
      id: `mem-${Date.now().toString(36)}-${(memoryCounter++).toString(36)}`,
      project: this.project,
      kind,
      text: redactSecrets(text).slice(0, 8000),
      tags: (options.tags ?? []).map(t => t.trim().toLowerCase()).filter(Boolean).slice(0, 20),
      createdAt: Date.now(),
      data: safeData
    };

    this.entries.push(entry);
    await this.persist();
    return entry;
  }

  async recall(options: { kind?: MemoryKind; tag?: string; limit?: number; query?: string } = {}): Promise<MemoryEntry[]> {
    await this.init();
    let list = [...this.entries];

    if (options.kind) list = list.filter(e => e.kind === options.kind);
    if (options.tag) list = list.filter(e => e.tags.includes(options.tag!.toLowerCase()));
    if (options.query) {
      const q = options.query.toLowerCase();
      list = list.filter(e => e.text.toLowerCase().includes(q) || e.tags.some(t => t.includes(q)));
    }

    list.sort((a, b) => b.createdAt - a.createdAt);
    return list.slice(0, options.limit ?? 100);
  }

  async search(query: string): Promise<MemoryEntry[]> { return this.recall({ query }); }

  async forget(id: string): Promise<boolean> {
    await this.init();
    const before = this.entries.length;
    this.entries = this.entries.filter(e => e.id !== id);
    if (this.entries.length === before) return false;
    await this.persist();
    return true;
  }

  async clear(): Promise<void> {
    await this.init();
    this.entries = [];
    await this.persist();
  }

  async size(): Promise<number> { await this.init(); return this.entries.length; }

  /** Bloco de contexto para injetar no motor de IA. Sem segredos. */
  async context(limit = 20): Promise<string> {
    const entries = await this.recall({ limit });
    if (entries.length === 0) return "";
    return entries
      .map(e => `- [${e.kind}] ${e.text}`)
      .join("\n");
  }

  private async persist(): Promise<void> {
    const all = await this.store.load();
    const others = all.filter(e => e.project !== this.project);
    await this.store.save([...others, ...this.entries]);
  }
}

const SECRET_KEYS = /(token|secret|password|passwd|api[_-]?key|authorization|credential|private[_-]?key)/i;

function sanitizeData(data?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!data) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (SECRET_KEYS.test(key)) continue; // nunca persiste segredo
    if (typeof value === "string") {
      const safe = redactSecrets(value);
      if (containsSecret(safe)) continue;
      out[key] = safe.slice(0, 4000);
    } else if (value === null || typeof value === "number" || typeof value === "boolean") {
      out[key] = value;
    } else if (Array.isArray(value)) {
      out[key] = value.slice(0, 50).map(v => typeof v === "string" ? redactSecrets(v).slice(0, 500) : v);
    }
    // objetos aninhados complexos são ignorados
  }
  return out;
}
