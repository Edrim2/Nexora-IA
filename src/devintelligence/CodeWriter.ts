import { unifiedDiff } from "./diff.ts";
import { normalizePath, assertWritablePath, baseName } from "./paths.ts";
import type { FileChange, PendingChange, WorkspaceFs } from "./types.ts";

let changeCounter = 0;
function nextId(prefix: string): string {
  changeCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${changeCounter.toString(36)}`;
}

// ---------------------------------------------------------------- text edits

export interface SearchReplaceEdit {
  /** Texto exato a procurar. Deve ocorrer exatamente uma vez. */
  search: string;
  /** Texto de substituição. */
  replace: string;
}

export interface LineRangeEdit {
  /** Linha inicial (1-based, inclusiva). */
  startLine: number;
  /** Linha final (1-based, inclusiva). */
  endLine: number;
  /** Conteúdo substituto (pode ser vazio para remover). */
  replacement: string;
}

export class EditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EditError";
  }
}

/** Aplica edições por correspondência exata. Ordem aplicada de trás para frente. */
export function applySearchReplace(content: string, edits: SearchReplaceEdit[]): string {
  let output = content;

  // Aplica da última para a primeira para preservar índices.
  const resolved = edits.map(edit => {
    if (typeof edit.search !== "string" || edit.search.length === 0) {
      throw new EditError("edit.search não pode ser vazio.");
    }
    const first = output.indexOf(edit.search);
    if (first === -1) throw new EditError(`Texto não encontrado: ${preview(edit.search)}`);
    if (output.indexOf(edit.search, first + 1) !== -1) {
      throw new EditError(`Texto ocorre mais de uma vez: ${preview(edit.search)}`);
    }
    return { start: first, end: first + edit.search.length, replace: edit.replace };
  });

  resolved.sort((a, b) => b.start - a.start);
  for (const edit of resolved) {
    output = output.slice(0, edit.start) + edit.replace + output.slice(edit.end);
  }
  return output;
}

function preview(text: string): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > 60 ? single.slice(0, 57) + "..." : single;
}

/** Aplica edições por faixa de linhas (1-based, inclusiva). */
export function applyLineEdits(content: string, edits: LineRangeEdit[]): string {
  const lines = content.split(/\r?\n/);
  const sorted = [...edits].sort((a, b) => b.startLine - a.startLine);

  for (const edit of sorted) {
    if (!Number.isInteger(edit.startLine) || !Number.isInteger(edit.endLine)) {
      throw new EditError("startLine/endLine devem ser inteiros.");
    }
    if (edit.startLine < 1 || edit.endLine < edit.startLine || edit.endLine > lines.length) {
      throw new EditError(
        `Faixa de linhas inválida: ${edit.startLine}-${edit.endLine} (arquivo tem ${lines.length} linhas).`
      );
    }
    const replacement = edit.replacement === "" ? [] : edit.replacement.split(/\r?\n/);
    lines.splice(edit.startLine - 1, edit.endLine - edit.startLine + 1, ...replacement);
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------- CodeWriter

export interface CodeWriterOptions {
  /** `true` permite sobrescrever arquivo existente em `create`. */
  allowOverwrite?: boolean;
  author?: "agent" | "user";
  /** `true` não grava nada, só calcula o diff. */
  dryRun?: boolean;
}

/**
 * CodeWriter: criação e edição de código com rastreabilidade.
 * Toda alteração devolve `FileChange` com diff e conteúdo antes/depois.
 * Nada é enviado ao GitHub por aqui.
 */
export class CodeWriter {
  private readonly historyLog: FileChange[] = [];

  private readonly fs: WorkspaceFs;
  constructor(fs: WorkspaceFs) { this.fs = fs; }

  history(): FileChange[] {
    return [...this.historyLog];
  }

  async create(path: string, content: string, options: CodeWriterOptions = {}): Promise<FileChange> {
    const key = normalizePath(path);
    assertWritablePath(key);

    const exists = await this.fs.exists(key);
    if (exists && !options.allowOverwrite) {
      throw new EditError(`Arquivo já existe: ${key}. Use allowOverwrite ou update.`);
    }

    const before = exists ? await this.fs.read(key).catch(() => null) : null;
    if (!options.dryRun) await this.fs.write(key, content);

    return this.record({
      kind: exists ? "update" : "create",
      path: key, before, after: content, options
    });
  }

  async update(path: string, content: string, options: CodeWriterOptions = {}): Promise<FileChange> {
    const key = normalizePath(path);
    assertWritablePath(key);
    if (!(await this.fs.exists(key))) throw new EditError(`Arquivo não encontrado: ${key}`);

    const before = await this.fs.read(key);
    if (!options.dryRun) await this.fs.write(key, content);

    return this.record({ kind: "update", path: key, before, after: content, options });
  }

  async edit(
    path: string,
    edits: SearchReplaceEdit[] | LineRangeEdit[],
    options: CodeWriterOptions = {}
  ): Promise<FileChange> {
    const key = normalizePath(path);
    assertWritablePath(key);
    if (!(await this.fs.exists(key))) throw new EditError(`Arquivo não encontrado: ${key}`);

    const before = await this.fs.read(key);
    const after = isLineEdits(edits)
      ? applyLineEdits(before, edits)
      : applySearchReplace(before, edits);

    if (!options.dryRun) await this.fs.write(key, after);
    return this.record({ kind: "update", path: key, before, after, options });
  }

  async remove(path: string, options: CodeWriterOptions = {}): Promise<FileChange> {
    const key = normalizePath(path);
    assertWritablePath(key);
    if (!(await this.fs.exists(key))) throw new EditError(`Arquivo não encontrado: ${key}`);

    const before = await this.fs.read(key).catch(() => null);
    if (!options.dryRun) await this.fs.remove(key);

    return this.record({ kind: "delete", path: key, before, after: null, options });
  }

  async rename(from: string, to: string, options: CodeWriterOptions = {}): Promise<FileChange> {
    const fromKey = normalizePath(from);
    const toKey = normalizePath(to);
    assertWritablePath(toKey);
    if (!(await this.fs.exists(fromKey))) throw new EditError(`Origem não encontrada: ${fromKey}`);

    const before = await this.fs.read(fromKey).catch(() => null);
    if (!options.dryRun) await this.fs.rename(fromKey, toKey);

    const change = this.record({
      kind: "rename", path: toKey, from: fromKey, before, after: before, options
    });
    return change;
  }

  /** Aplica uma lista de alterações. Devolve o log. */
  async apply(changes: PendingChange[], options: CodeWriterOptions = {}): Promise<FileChange[]> {
    const applied: FileChange[] = [];
    for (const change of changes) {
      switch (change.kind) {
        case "create":
          applied.push(await this.create(change.path, change.after ?? "", { ...options, allowOverwrite: true }));
          break;
        case "update":
          applied.push(await this.update(change.path, change.after ?? "", options));
          break;
        case "delete":
          applied.push(await this.remove(change.path, options));
          break;
        case "rename":
          applied.push(await this.rename(change.from ?? change.path, change.path, options));
          break;
      }
    }
    return applied;
  }

  /** Desfaz a última alteração registrada (restaura `before`). */
  async undoLast(): Promise<FileChange | null> {
    const last = this.historyLog[this.historyLog.length - 1];
    if (!last) return null;

    if (last.kind === "create") await this.fs.remove(last.path).catch(() => undefined);
    else if (last.kind === "delete") { if (last.before !== null) await this.fs.write(last.path, last.before); }
    else if (last.kind === "rename") {
      await this.fs.rename(last.path, last.from ?? last.path).catch(() => undefined);
    } else if (last.after !== null) await this.fs.write(last.path, last.before ?? "");

    this.historyLog.pop();
    return last;
  }

  /** Preview sem gravar. */
  async preview(change: PendingChange): Promise<string> {
    const key = normalizePath(change.path);
    const before = await this.fs.read(key).catch(() => null);
    const after = change.kind === "delete" ? null : (change.after ?? "");
    return unifiedDiff(before ?? "", after ?? "", {
      fromFile: `a/${key}`, toFile: `b/${key}`
    });
  }

  private record(args: {
    kind: FileChange["kind"];
    path: string;
    from?: string;
    before: string | null;
    after: string | null;
    options: CodeWriterOptions;
  }): FileChange {
    const change: FileChange = {
      id: nextId("change"),
      kind: args.kind,
      path: args.path,
      from: args.from,
      before: args.before,
      after: args.after,
      diff: unifiedDiff(args.before ?? "", args.after ?? "", {
        fromFile: `a/${args.from ?? args.path}`,
        toFile: args.kind === "delete" ? "/dev/null" : `b/${args.path}`
      }),
      at: Date.now(),
      author: args.options.author ?? "agent"
    };
    this.historyLog.push(change);
    return change;
  }
}

function isLineEdits(edits: SearchReplaceEdit[] | LineRangeEdit[]): edits is LineRangeEdit[] {
  return edits.length > 0 && typeof (edits[0] as LineRangeEdit).startLine === "number";
}

export function fileName(path: string): string {
  return baseName(path);
}
