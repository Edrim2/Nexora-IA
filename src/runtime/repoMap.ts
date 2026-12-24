/**
 * Mapa do repositório inspirado no repo map do Aider (Apache-2.0):
 * em vez de listar símbolos por ordem alfabética, monta um grafo de
 * dependências e prioriza os símbolos mais centrais e relevantes ao objetivo.
 *
 * Puro e testável, sem tree-sitter nativo (funciona no WebView do Android).
 */
import { extractSymbols } from "./repoIndex.ts";
import { goalTerms } from "./repoContext.ts";

export interface RepoMapOptions {
  maxChars?: number;
  maxFiles?: number;
}

const IMPORT_PATTERNS = [
  /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
  /require\(\s*['"]([^'"]+)['"]\s*\)/g
];

function normalizePath(path: string): string {
  return path.replace(/^\.\//, "").replace(/\\/g, "/");
}

function resolveImport(fromFile: string, specifier: string, paths: Set<string>): string | null {
  if (!specifier.startsWith(".")) return null;
  const base = normalizePath(fromFile).split("/").slice(0, -1);
  for (const part of specifier.replace(/^\.\//, "").split("/")) {
    if (part === "..") base.pop();
    else base.push(part);
  }
  const candidate = base.join("/");
  for (const suffix of ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".py", ".go", ".rs", "/index.ts", "/index.js"]) {
    if (paths.has(candidate + suffix)) return candidate + suffix;
  }
  return null;
}

function dependencies(files: Record<string, string>): Map<string, string[]> {
  const paths = new Set(Object.keys(files).map(normalizePath));
  const graph = new Map<string, string[]>();
  for (const path of paths) {
    const refs = new Set<string>();
    const content = files[path] ?? "";
    for (const pattern of IMPORT_PATTERNS) {
      for (const match of content.matchAll(pattern)) {
        const target = resolveImport(path, match[1], paths);
        if (target && target !== path) refs.add(target);
      }
    }
    graph.set(path, [...refs]);
  }
  return graph;
}

/** Centralidade por propagate de importância (PageRank simplificado, 3 iterações). */
export function fileCentrality(graph: Map<string, string[]>): Map<string, number> {
  const nodes = [...graph.keys()];
  if (nodes.length === 0) return new Map();
  let score = new Map(nodes.map(node => [node, 1 / nodes.length]));
  const incoming = new Map(nodes.map(node => [node, [] as string[]]));
  for (const [from, targets] of graph) {
    for (const to of targets) incoming.get(to)?.push(from);
  }

  for (let i = 0; i < 3; i++) {
    const next = new Map<string, number>();
    for (const node of nodes) {
      let value = 0.15 / nodes.length;
      for (const from of incoming.get(node) ?? []) {
        const out = Math.max(1, graph.get(from)?.length ?? 1);
        value += 0.85 * (score.get(from) ?? 0) / out;
      }
      next.set(node, value);
    }
    score = next;
  }
  return score;
}

export function buildRepoMap(
  files: Record<string, string>,
  goal = "",
  options: RepoMapOptions = {}
): string {
  const maxChars = options.maxChars ?? 3000;
  const maxFiles = options.maxFiles ?? 60;
  const graph = dependencies(files);
  const centrality = fileCentrality(graph);
  const terms = goalTerms(goal);

  const ranked = [...graph.keys()]
    .map(path => {
      const symbols = extractSymbols(path, files[path] ?? "");
      const lower = path.toLowerCase();
      const relevance = terms.filter(term => lower.includes(term)).length * 2;
      return { path, symbols, score: (centrality.get(path) ?? 0) * 100 + relevance };
    })
    .filter(item => item.symbols.length > 0)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, maxFiles);

  const lines: string[] = ["Mapa do repositório (arquivos e símbolos mais centrais):"];
  let used = lines[0].length;

  for (const item of ranked) {
    const deps = graph.get(item.path) ?? [];
    const line = `${item.path}: ${item.symbols.slice(0, 20).join(", ")}${deps.length ? ` → usa ${deps.slice(0, 4).join(", ")}` : ""}`;
    if (used + line.length + 1 > maxChars) break;
    lines.push(line);
    used += line.length + 1;
  }

  return lines.length > 1 ? lines.join("\n") : "";
}
