/** Diff unificado real (linhas), com trim de prefixo/sufixo comum. */

export type DiffOpKind = "context" | "add" | "remove";

export interface DiffOp {
  kind: DiffOpKind;
  text: string;
  /** Linha (1-based) no arquivo original, se aplicável. */
  oldLine?: number;
  /** Linha (1-based) no arquivo novo, se aplicável. */
  newLine?: number;
}

export interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  ops: DiffOp[];
}

export function splitLines(text: string): string[] {
  if (text === "") return [];
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  // Um \n final não cria uma linha extra vazia.
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function commonPrefixLength(a: string[], b: string[]): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

function commonSuffixLength(a: string[], b: string[], prefix: number): number {
  let n = 0;
  const aMax = a.length - prefix;
  const bMax = b.length - prefix;
  while (n < aMax && n < bMax && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

/** LCS clássico por programação dinâmica sobre o "miolo" diferente. */
function lcsOps(a: string[], b: string[]): DiffOp[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map(text => ({ kind: "add" as const, text }));
  if (m === 0) return a.map(text => ({ kind: "remove" as const, text }));

  // Guarda de segurança para arquivos enormes.
  const MAX_CELLS = 4_000_000;
  if (n * m > MAX_CELLS) return fallbackOps(a, b);

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ kind: "context", text: a[i] });
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: "remove", text: a[i] });
      i++;
    } else {
      ops.push({ kind: "add", text: b[j] });
      j++;
    }
  }
  while (i < n) { ops.push({ kind: "remove", text: a[i] }); i++; }
  while (j < m) { ops.push({ kind: "add", text: b[j] }); j++; }
  return ops;
}

function fallbackOps(a: string[], b: string[]): DiffOp[] {
  return [
    ...a.map(text => ({ kind: "remove" as const, text })),
    ...b.map(text => ({ kind: "add" as const, text }))
  ];
}

export function diffOps(before: string, after: string): DiffOp[] {
  const a = splitLines(before);
  const b = splitLines(after);
  const prefix = commonPrefixLength(a, b);
  const suffix = commonSuffixLength(a, b, prefix);

  const ops: DiffOp[] = [];
  for (let i = 0; i < prefix; i++) ops.push({ kind: "context", text: a[i] });

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  ops.push(...lcsOps(midA, midB));

  for (let i = a.length - suffix; i < a.length; i++) ops.push({ kind: "context", text: a[i] });

  // Numeração de linhas.
  let oldLine = 1;
  let newLine = 1;
  for (const op of ops) {
    if (op.kind === "context") {
      op.oldLine = oldLine; op.newLine = newLine; oldLine++; newLine++;
    } else if (op.kind === "remove") {
      op.oldLine = oldLine; oldLine++;
    } else {
      op.newLine = newLine; newLine++;
    }
  }
  return ops;
}

export function buildHunks(ops: DiffOp[], contextLines = 3): DiffHunk[] {
  const changed = ops.map((op, index) => ({ op, index })).filter(x => x.op.kind !== "context");
  if (changed.length === 0) return [];

  const ranges: Array<[number, number]> = [];
  for (const { index } of changed) {
    const start = Math.max(0, index - contextLines);
    const end = Math.min(ops.length - 1, index + contextLines);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }

  return ranges.map(([start, end]) => {
    const slice = ops.slice(start, end + 1);
    let oldStart = 1;
    let newStart = 1;
    // Encontra a primeira linha ancorada.
    const anchor = slice.find(op => op.oldLine !== undefined || op.newLine !== undefined);
    if (anchor) {
      oldStart = anchor.oldLine ?? Math.max(1, (anchor.newLine ?? 1));
      newStart = anchor.newLine ?? Math.max(1, (anchor.oldLine ?? 1));
    }
    let oldCount = 0;
    let newCount = 0;
    for (const op of slice) {
      if (op.kind !== "add") oldCount++;
      if (op.kind !== "remove") newCount++;
    }
    return { oldStart, oldCount, newStart, newCount, ops: slice };
  });
}

export interface UnifiedDiffOptions {
  /** Nome no cabeçalho `---`. */
  fromFile?: string;
  /** Nome no cabeçalho `+++`. */
  toFile?: string;
  contextLines?: number;
}

export function unifiedDiff(before: string, after: string, options: UnifiedDiffOptions = {}): string {
  const fromFile = options.fromFile ?? "a";
  const toFile = options.toFile ?? "b";
  if (before === after) return "";

  const hunks = buildHunks(diffOps(before, after), options.contextLines ?? 3);
  if (hunks.length === 0) return "";

  const lines: string[] = [`--- ${fromFile}`, `+++ ${toFile}`];
  for (const hunk of hunks) {
    const oldRange = hunk.oldCount === 1 ? `${hunk.oldStart}` : `${hunk.oldStart},${hunk.oldCount}`;
    const newRange = hunk.newCount === 1 ? `${hunk.newStart}` : `${hunk.newStart},${hunk.newCount}`;
    lines.push(`@@ -${oldRange} +${newRange} @@`);
    for (const op of hunk.ops) {
      const prefix = op.kind === "context" ? " " : op.kind === "add" ? "+" : "-";
      lines.push(prefix + op.text);
    }
  }
  return lines.join("\n") + "\n";
}

/** Estatística simples. */
export function diffStat(before: string, after: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const op of diffOps(before, after)) {
    if (op.kind === "add") added++;
    else if (op.kind === "remove") removed++;
  }
  return { added, removed };
}
