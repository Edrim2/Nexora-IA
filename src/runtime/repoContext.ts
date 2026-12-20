/**
 * Contexto de repositório para a IA.
 *
 * A IA não pode receber um repositório inteiro: aqui montamos uma árvore curta
 * e os arquivos mais relevantes para o objetivo, dentro de um orçamento de
 * caracteres. Puro e testável (sem navegador).
 */
import { buildRepoIndex, formatRepoIndex } from "./repoIndex.ts";
import { smartClip } from "./textClip.ts";

export interface RepoContextOptions {
  maxTreeEntries?: number;
  maxFiles?: number;
  maxChars?: number;
}

export interface RepoContext {
  text: string;
  files: string[];
  totalFiles: number;
  truncated: boolean;
}

const DEFAULT_OPTIONS: Required<RepoContextOptions> = {
  maxTreeEntries: 120,
  maxFiles: 6,
  maxChars: 12000
};

/** Termos úteis do objetivo (ignora palavras muito curtas/comuns). */
export function goalTerms(goal: string): string[] {
  const stop = new Set([
    "para", "com", "uma", "esse", "essa", "isso", "que", "não", "nao", "por",
    "dos", "das", "the", "and", "for", "you", "use", "crie", "faça", "faca",
    "edite", "corrija", "ajuste", "teste", "testar", "todos", "todo"
  ]);
  return [...new Set(
    (goal.toLowerCase().match(/[a-zà-ÿ0-9_./-]{3,}/g) ?? [])
      .filter(term => !stop.has(term))
      .slice(0, 16)
  )];
}

function relevance(path: string, content: string, terms: readonly string[]): number {
  const lowerPath = path.toLowerCase();
  const sample = content.slice(0, 20000).toLowerCase();
  let score = 0;

  for (const term of terms) {
    if (lowerPath.includes(term)) score += 6;
    let index = sample.indexOf(term);
    let hits = 0;
    while (index !== -1 && hits < 4) {
      hits++;
      score += 1;
      index = sample.indexOf(term, index + term.length);
    }
  }

  if (/(^|\/)(readme|package\.json|tsconfig|requirements|pom\.xml|build\.gradle|go\.mod|cargo\.toml)/i.test(path)) score += 1;
  if (/\.(md|txt)$/i.test(path)) score -= 1;
  if (content.length > 200000) score -= 1;
  return score;
}

export function buildRepoContext(
  files: Record<string, string>,
  goal: string,
  options: RepoContextOptions = {}
): RepoContext {
  const config = { ...DEFAULT_OPTIONS, ...options };
  const paths = Object.keys(files).sort();
  const terms = goalTerms(goal);

  const ranked = paths
    .map(path => ({ path, score: relevance(path, files[path] ?? "", terms) }))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, config.maxFiles)
    .filter(item => item.score > 0 || terms.length === 0);

  const tree = paths.slice(0, config.maxTreeEntries);
  const parts: string[] = [];

  parts.push(`Árvore do repositório (${paths.length} arquivo(s)${paths.length > tree.length ? `, mostrando ${tree.length}` : ""}):`);
  parts.push(tree.join("\n"));
  if (paths.length > tree.length) parts.push(`… e mais ${paths.length - tree.length} arquivo(s).`);

  const index = formatRepoIndex(buildRepoIndex(files));
  if (index.includes(":")) parts.push("", index);

  if (ranked.length > 0) {
    parts.push("\nArquivos mais relevantes para o objetivo:");
    let budget = config.maxChars;
    const included: string[] = [];
    let truncated = false;

    for (const item of ranked) {
      const content = files[item.path] ?? "";
      const header = `\n--- ${item.path} (${content.length} caracteres) ---\n`;
      if (budget - header.length <= 0) { truncated = true; break; }

      const room = budget - header.length;
      const body = smartClip(content, room);
      if (content.length > room) truncated = true;

      parts.push(header + body);
      included.push(item.path);
      budget -= header.length + body.length;
      if (budget <= 0) { truncated = true; break; }
    }

    return {
      text: parts.join("\n"),
      files: included,
      totalFiles: paths.length,
      truncated
    };
  }

  return { text: parts.join("\n"), files: [], totalFiles: paths.length, truncated: paths.length > tree.length };
}

/** Memória do repositório formatada para entrar no prompt. */
export function formatRepoMemory(entries: ReadonlyArray<{ goal: string; summary: string }>): string {
  if (entries.length === 0) return "";
  return entries
    .slice(0, 5)
    .map(entry => `- Objetivo: ${entry.goal}\n  Resultado: ${entry.summary}`)
    .join("\n");
}
