/**
 * NodeWorkspaceFs — implementação real de `WorkspaceFs` sobre o disco.
 * Usada pelo `nexora-agent` (Node CLI) e pelos testes de integração.
 *
 * Segurança: todo caminho é resolvido dentro de `root`; symlinks que
 * escapam são bloqueados; `.git`, `.env`, `.ssh` não são escritos.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { realpath } from "node:fs/promises";

import { assertWritablePath, normalizePath } from "../../src/devintelligence/paths.ts";
import type { FileStat, WorkspaceFs } from "../../src/devintelligence/types.ts";

const EXCLUDED = new Set([".git", "node_modules", "dist", "build", ".gradle", ".next", "coverage"]);

export class NodeWorkspaceFs implements WorkspaceFs {
  readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  /** Resolve e garante que fica dentro de root. */
  private async resolve(relative: string, allowMissing = false): Promise<string> {
    const normalized = normalizePath(relative);
    const candidate = path.resolve(this.root, normalized);

    if (candidate !== this.root && !candidate.startsWith(this.root + path.sep)) {
      throw new Error(`Acesso fora do workspace bloqueado: ${relative}`);
    }

    // symlink escape
    const check = async (p: string) => {
      try {
        const real = await realpath(p);
        if (real !== this.root && !real.startsWith(this.root + path.sep)) {
          throw new Error(`Link simbólico fora do workspace bloqueado: ${relative}`);
        }
      } catch (error) {
        if (!allowMissing) throw error;
      }
    };

    if (!allowMissing) {
      await check(candidate);
    } else {
      const parent = path.dirname(candidate);
      await check(parent);
    }

    return candidate;
  }

  async list(dir = ""): Promise<FileStat[]> {
    const absolute = await this.resolve(dir);
    let entries;
    try {
      entries = await fs.readdir(absolute, { withFileTypes: true });
    } catch {
      return [];
    }

    const out: FileStat[] = [];
    for (const entry of entries) {
      if (EXCLUDED.has(entry.name) || entry.name.startsWith(".nexora")) continue;
      const full = path.join(absolute, entry.name);
      const rel = normalizePath(path.relative(this.root, full));
      try {
        const stat = await fs.stat(full);
        out.push({
          path: rel,
          kind: entry.isDirectory() ? "dir" : "file",
          size: entry.isDirectory() ? 0 : stat.size,
          updatedAt: stat.mtimeMs
        });
      } catch { /* ignore */ }
    }
    out.sort((a, b) => a.path.localeCompare(b.path));
    return out;
  }

  async read(relative: string): Promise<string> {
    const absolute = await this.resolve(relative);
    return fs.readFile(absolute, "utf-8");
  }

  async write(relative: string, content: string): Promise<void> {
    const normalized = normalizePath(relative);
    assertWritablePath(normalized);
    const absolute = await this.resolve(normalized, true);
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, content, "utf-8");
  }

  async remove(relative: string): Promise<void> {
    const normalized = normalizePath(relative);
    assertWritablePath(normalized);
    const absolute = await this.resolve(normalized);
    await fs.rm(absolute, { recursive: true, force: true });
  }

  async exists(relative: string): Promise<boolean> {
    try {
      await this.resolve(relative, true);
      await fs.access(path.resolve(this.root, normalizePath(relative)));
      return true;
    } catch {
      return false;
    }
  }

  async rename(from: string, to: string): Promise<void> {
    const fromNormalized = normalizePath(from);
    const toNormalized = normalizePath(to);
    assertWritablePath(toNormalized);
    const fromAbsolute = await this.resolve(fromNormalized);
    const toAbsolute = await this.resolve(toNormalized, true);
    await fs.mkdir(path.dirname(toAbsolute), { recursive: true });
    await fs.rename(fromAbsolute, toAbsolute);
  }
}
