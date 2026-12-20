/**
 * Índice de símbolos do repositório.
 *
 * Em vez de mandar arquivos inteiros para a IA, extrai o que cada arquivo
 * exporta/define. Dá um mapa barato do projeto e melhora o contexto das
 * missões. Puro e testável.
 */
export interface RepoIndex {
  files: number;
  symbols: Record<string, string[]>;
}

const MAX_SYMBOLS_PER_FILE = 40;

export function extractSymbols(path: string, content: string): string[] {
  const symbols = new Set<string>();
  const add = (name: string | undefined) => {
    const clean = (name ?? "").trim();
    if (clean && symbols.size < MAX_SYMBOLS_PER_FILE) symbols.add(clean);
  };

  if (/\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(path)) {
    for (const match of content.matchAll(/^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm)) {
      add(match[1]);
    }
    for (const match of content.matchAll(/^\s*export\s*\{([^}]+)\}/gm)) {
      for (const part of match[1].split(",")) add(part.trim().split(/\s+as\s+/).pop());
    }
  } else if (/\.py$/i.test(path)) {
    for (const match of content.matchAll(/^\s*(?:async\s+)?(?:def|class)\s+([A-Za-z_]\w*)/gm)) add(match[1]);
  } else if (/\.go$/i.test(path)) {
    for (const match of content.matchAll(/^\s*(?:func|type)\s+(?:\([^)]*\)\s*)?([A-Z]\w*)/gm)) add(match[1]);
  } else if (/\.rs$/i.test(path)) {
    for (const match of content.matchAll(/^\s*pub\s+(?:async\s+)?(?:fn|struct|enum|trait|mod|const|type)\s+(\w+)/gm)) add(match[1]);
  } else if (/\.(kt|java)$/i.test(path)) {
    for (const match of content.matchAll(/^\s*(?:public|private|internal|protected)?\s*(?:data\s+|open\s+|abstract\s+)?(?:class|interface|object|enum\s+class|fun)\s+([A-Za-z_]\w*)/gm)) add(match[1]);
  }

  return [...symbols];
}

export function buildRepoIndex(files: Record<string, string>, maxFiles = 300): RepoIndex {
  const symbols: Record<string, string[]> = {};
  const paths = Object.keys(files).sort().slice(0, maxFiles);
  for (const path of paths) {
    const found = extractSymbols(path, files[path] ?? "");
    if (found.length > 0) symbols[path] = found;
  }
  return { files: paths.length, symbols };
}

export function formatRepoIndex(index: RepoIndex, maxChars = 2500): string {
  const lines: string[] = [`Símbolos principais (${Object.keys(index.symbols).length} arquivo(s) com declarações):`];
  let used = lines[0].length;

  for (const [path, symbols] of Object.entries(index.symbols)) {
    const line = `${path}: ${symbols.join(", ")}`;
    if (used + line.length + 1 > maxChars) { lines.push("…(índice truncado)"); break; }
    lines.push(line);
    used += line.length + 1;
  }

  return lines.join("\n");
}
