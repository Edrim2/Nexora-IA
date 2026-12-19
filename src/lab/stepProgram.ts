/**
 * Preparação de execução passo a passo (Laboratório).
 *
 * Transforma um script JavaScript em um gerador: cada declaração de topo vira um
 * `yield` com um retrato das variáveis visíveis naquele ponto. O worker executa
 * um passo de cada vez e devolve o retrato para a interface.
 *
 * É experimental: blocos (if/for/while) contam como um passo só e destructuring
 * de declarações pode não aparecer no retrato.
 */
export interface StepStatement {
  index: number;
  text: string;
  startLine: number;
  endLine: number;
}

export interface StepProgram {
  source: string;
  statements: StepStatement[];
  variables: string[];
}

const CONTINUATION_END = /(?:[=+\-*/%&|^<>!?:,.([]|\&\&|\|\||=>|\?\.|\.)$/;
const CONTINUATION_START = /^(?:[+\-*/%&|^<>?:.)\]]|&&|\|\||\?\?|\.|else\b|catch\b|finally\b)/;

interface ScannerState {
  depth: number;
  quote: string | null;
  escaped: boolean;
  inLineComment: boolean;
  inBlockComment: boolean;
}

function newState(): ScannerState {
  return { depth: 0, quote: null, escaped: false, inLineComment: false, inBlockComment: false };
}

function feed(state: ScannerState, text: string): void {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (state.inLineComment) {
      if (ch === "\n") state.inLineComment = false;
      continue;
    }
    if (state.inBlockComment) {
      if (ch === "*" && next === "/") { state.inBlockComment = false; i++; }
      continue;
    }
    if (state.quote) {
      if (state.escaped) { state.escaped = false; continue; }
      if (ch === "\\") { state.escaped = true; continue; }
      if (ch === state.quote) state.quote = null;
      continue;
    }

    if (ch === "/" && next === "/") { state.inLineComment = true; i++; continue; }
    if (ch === "/" && next === "*") { state.inBlockComment = true; i++; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { state.quote = ch; continue; }
    if (ch === "(" || ch === "[" || ch === "{") { state.depth++; continue; }
    if (ch === ")" || ch === "]" || ch === "}") { state.depth = Math.max(0, state.depth - 1); }
  }
}

function isComplete(accumulated: string, state: ScannerState, nextLine: string): boolean {
  if (state.quote || state.inBlockComment || state.depth > 0) return false;
  const trimmed = accumulated.trim();
  if (!trimmed) return false;
  if (CONTINUATION_END.test(trimmed)) return false;
  if (nextLine !== undefined && CONTINUATION_START.test(nextLine.trim())) return false;
  return true;
}

/** Divide o código em declarações de topo, guardando as linhas de cada uma. */
export function splitTopLevelStatements(code: string): StepStatement[] {
  const lines = code.split("\n");
  const statements: StepStatement[] = [];
  const state = newState();
  let buffer: string[] = [];
  let startLine = 0;

  const flush = (endLine: number) => {
    const text = buffer.join("\n").trim();
    buffer = [];
    if (!text) return;
    // Ignora declarações que só têm comentários.
    const withoutComments = text
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "")
      .trim();
    if (!withoutComments) return;
    statements.push({ index: statements.length, text, startLine: startLine + 1, endLine: endLine + 1 });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (buffer.length === 0) startLine = i;
    buffer.push(line);
    feed(state, line + "\n");

    const accumulated = buffer.join("\n");
    const endsWithSemicolon = /;\s*(?:\/\/.*)?$/.test(line);
    const nextLine = lines[i + 1] ?? "";

    if (state.inLineComment) state.inLineComment = false;

    if (endsWithSemicolon && isComplete(accumulated, state, nextLine)) {
      flush(i);
    } else if (isComplete(accumulated, state, nextLine)) {
      // Linha completa sem `;` (ex.: bloco if/for, expressão).
      flush(i);
    }
  }
  flush(lines.length - 1);

  return statements;
}

/** Nomes declarados no topo (let/const/var/function/class), para o retrato. */
export function collectDeclaredNames(statements: readonly StepStatement[]): string[] {
  const names = new Set<string>();
  const declaration = /^\s*(?:let|const|var)\s+([\s\S]*)$/;
  const named = /\b(?:function|class)\s+([A-Za-z_$][\w$]*)/g;

  for (const statement of statements) {
    for (const match of statement.text.matchAll(named)) names.add(match[1]);

    const decl = statement.text.match(declaration);
    if (!decl) continue;

    const body = decl[1];
    // Separa `a = 1, b = 2` no nível de topo (vírgulas fora de (), [], {}).
    let depth = 0;
    let current = "";
    const parts: string[] = [];
    let quote: string | null = null;
    let escaped = false;

    for (const ch of body) {
      if (quote) {
        current += ch;
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") { quote = ch; current += ch; continue; }
      if (ch === "(" || ch === "[" || ch === "{") depth++;
      if (ch === ")" || ch === "]" || ch === "}") depth--;
      if (ch === "," && depth === 0) { parts.push(current); current = ""; continue; }
      current += ch;
    }
    parts.push(current);

    for (const part of parts) {
      const value = part.trim();
      if (!value) continue;
      if (value.startsWith("{") || value.startsWith("[")) {
        collectPatternNames(value, names);
        continue;
      }
      const id = value.match(/^([A-Za-z_$][\w$]*)/);
      if (id) names.add(id[1]);
    }
  }

  return [...names].filter(name => !["if", "for", "while", "switch", "return", "function"].includes(name));
}

/** Nomes ligados por um padrão de destructuring (`{ a, b: c, ...rest }`, `[x, y]`). */
function collectPatternNames(pattern: string, names: Set<string>): void {
  const trimmed = pattern.trim();
  if (!trimmed) return;

  const open = trimmed[0];
  const close = open === "{" ? "}" : open === "[" ? "]" : "";
  if (!close) return;

  const end = trimmed.lastIndexOf(close);
  if (end <= 0) return;
  const inner = trimmed.slice(1, end);

  // Separa por vírgulas de topo.
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  let quote: string | null = null;
  for (const ch of inner) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; current += ch; continue; }
    if (ch === "{" || ch === "[" || ch === "(") depth++;
    if (ch === "}" || ch === "]" || ch === ")") depth--;
    if (ch === "," && depth === 0) { parts.push(current); current = ""; continue; }
    current += ch;
  }
  parts.push(current);

  for (const part of parts) {
    const value = part.trim().replace(/^\.\.\./, "");
    if (!value) continue;
    // `chave: alvo` / `chave: alvo = padrão`
    const target = value.includes(":")
      ? value.slice(value.indexOf(":") + 1).trim().split("=")[0].trim()
      : value.split("=")[0].trim();
    if (target.startsWith("{") || target.startsWith("[")) {
      collectPatternNames(target, names);
      continue;
    }
    const id = target.match(/^([A-Za-z_$][\w$]*)/);
    if (id) names.add(id[1]);
  }
}

const UNSUPPORTED = /^\s*(?:import|export)\b/m;

/**
 * Monta o gerador de passos. Retorna `null` para código vazio ou com
 * `import`/`export` (não suportados no sandbox).
 */
export function buildStepProgram(code: string): StepProgram | null {
  if (UNSUPPORTED.test(code)) return null;

  const statements = splitTopLevelStatements(code);
  if (statements.length === 0) return null;

  const variables = collectDeclaredNames(statements);
  const snapshot = `{${variables.map(name =>
    `${JSON.stringify(name)}: (() => { try { return __nxs(${name}); } catch { return "<indefinido>"; } })()`
  ).join(", ")}}`;

  const body = statements.map(statement => `${statement.text}\nyield ${snapshot};`).join("\n");

  const source = [
    'const __nxs = (value) => {',
    '  try {',
    '    if (typeof value === "function") return `[função ${value.name || "anônima"}]`;',
    '    if (typeof value === "undefined") return "undefined";',
    '    const json = JSON.stringify(value);',
    '    return json === undefined ? String(value) : JSON.parse(json);',
    '  } catch { return String(value); }',
    '};',
    'function* __nxmain() {',
    body,
    '}',
    'globalThis.__nxgen = __nxmain();'
  ].join("\n");

  return { source, statements, variables };
}
