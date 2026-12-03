import { normalizePath, assertWritablePath } from "./paths.ts";
import type { FileStat, WorkspaceFs } from "./types.ts";

/**
 * Workspace em memória, totalmente funcional.
 * Usado pelo Studio (projetos locais do app) e pelos testes.
 * `onChange` permite persistir (localStorage, disco, etc.).
 */
export class MemoryWorkspace implements WorkspaceFs {
  readonly root: string;
  private files = new Map<string, { content: string; updatedAt: number }>();
  private onChange?: () => void;

  constructor(root = "", files: Record<string, string> = {}, onChange?: () => void) {
    this.root = root;
    this.onChange = onChange;
    for (const [path, content] of Object.entries(files)) {
      this.files.set(normalizePath(path), { content, updatedAt: Date.now() });
    }
  }

  /** `true` se `path` é um diretório implícito (prefixo de algum arquivo). */
  private isDir(path: string): boolean {
    const p = normalizePath(path);
    if (p === "") return true;
    const prefix = p + "/";
    for (const key of this.files.keys()) {
      if (key.startsWith(prefix)) return true;
    }
    return false;
  }

  async list(dir = ""): Promise<FileStat[]> {
    const base = normalizePath(dir);
    const prefix = base === "" ? "" : base + "/";
    const names = new Map<string, FileStat>();

    for (const [path, entry] of this.files) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (rest === "") continue;

      const slash = rest.indexOf("/");
      if (slash === -1) {
        names.set(path, { path, kind: "file", size: entry.content.length, updatedAt: entry.updatedAt });
      } else {
        const dirPath = prefix + rest.slice(0, slash);
        if (!names.has(dirPath)) {
          names.set(dirPath, { path: dirPath, kind: "dir", size: 0, updatedAt: entry.updatedAt });
        }
      }
    }

    return [...names.values()].sort((a, b) => a.path.localeCompare(b.path));
  }

  async read(path: string): Promise<string> {
    const key = normalizePath(path);
    const entry = this.files.get(key);
    if (!entry) throw new Error(`Arquivo não encontrado: ${key}`);
    return entry.content;
  }

  async write(path: string, content: string): Promise<void> {
    const key = normalizePath(path);
    assertWritablePath(key);
    if (this.isDir(key)) throw new Error(`Caminho já é um diretório: ${key}`);
    this.files.set(key, { content, updatedAt: Date.now() });
    this.emit();
  }

  async remove(path: string): Promise<void> {
    const key = normalizePath(path);
    assertWritablePath(key);

    if (this.files.delete(key)) { this.emit(); return; }

    // Remoção de diretório.
    const prefix = key + "/";
    let removed = false;
    for (const existing of [...this.files.keys()]) {
      if (existing.startsWith(prefix)) { this.files.delete(existing); removed = true; }
    }
    if (!removed) throw new Error(`Caminho não encontrado: ${key}`);
    this.emit();
  }

  async exists(path: string): Promise<boolean> {
    const key = normalizePath(path);
    if (key === "") return true;
    return this.files.has(key) || this.isDir(key);
  }

  async rename(from: string, to: string): Promise<void> {
    const fromKey = normalizePath(from);
    const toKey = normalizePath(to);
    assertWritablePath(toKey);

    if (this.files.has(fromKey)) {
      const entry = this.files.get(fromKey)!;
      this.files.delete(fromKey);
      this.files.set(toKey, { ...entry, updatedAt: Date.now() });
      this.emit();
      return;
    }

    const prefix = fromKey + "/";
    let moved = false;
    for (const key of [...this.files.keys()]) {
      if (key.startsWith(prefix)) {
        const entry = this.files.get(key)!;
        this.files.delete(key);
        this.files.set(toKey + key.slice(fromKey.length), { ...entry, updatedAt: Date.now() });
        moved = true;
      }
    }
    if (!moved) throw new Error(`Origem não encontrada: ${fromKey}`);
    this.emit();
  }

  /** Snapshot serializável. */
  toJSON(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [path, entry] of [...this.files.entries()].sort()) out[path] = entry.content;
    return out;
  }

  static fromJSON(root: string, data: Record<string, string>, onChange?: () => void): MemoryWorkspace {
    return new MemoryWorkspace(root, data, onChange);
  }

  paths(): string[] {
    return [...this.files.keys()].sort();
  }

  private emit(): void {
    this.onChange?.();
  }
}
