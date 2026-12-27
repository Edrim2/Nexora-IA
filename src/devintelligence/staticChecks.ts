/**
 * Verificações estáticas do testador NEXORA.
 *
 * Rodam antes de qualquer execução e não precisam de toolchain: encontram
 * erros óbvios (JSON inválido, delimitadores desbalanceados, marcadores de
 * conflito de merge) direto no texto dos arquivos. Puro e testável.
 */
export interface CheckFinding {
  path: string;
  line: number;
  severity: "error" | "warning";
  message: string;
}

const CODE_EXTENSIONS = /\.(js|mjs|cjs|jsx|ts|tsx|json|css|scss|java|kt|go|rs|py|rb|php|c|h|cpp|hpp|sh)$/i;
const MAX_FILE_CHARS = 500_000;

export function checkJsonFile(path: string, content: string): CheckFinding[] {
  if (!/\.json$/i.test(path)) return [];
  try {
    JSON.parse(content);
    return [];
  } catch (error) {
    const message = error instanceof Error ? error.message : "JSON inválido";
    const position = message.match(/position (\d+)/);
    const line = position
      ? content.slice(0, Number(position[1])).split("\n").length
      : 1;
    return [{ path, line, severity: "error", message: `JSON inválido: ${message}` }];
  }
}

export function checkConflictMarkers(path: string, content: string): CheckFinding[] {
  const findings: CheckFinding[] = [];
  const lines = content.split("\n");
  lines.forEach((line, index) => {
    if (/^(<{7}|={7}|>{7})(\s|$)/.test(line)) {
      findings.push({
        path,
        line: index + 1,
        severity: "error",
        message: "Marcador de conflito de merge no arquivo."
      });
    }
  });
  return findings;
}

/** Confere (), [], {} respeitando strings e comentários. */
export function checkDelimiters(path: string, content: string): CheckFinding[] {
  if (!CODE_EXTENSIONS.test(path) || content.length > MAX_FILE_CHARS) return [];

  const findings: CheckFinding[] = [];
  const stack: Array<{ char: string; line: number }> = [];
  const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  let line = 1;
  let quote: string | null = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    const next = content[i + 1];
    if (ch === "\n") { line++; lineComment = false; continue; }

    if (lineComment) continue;
    if (blockComment) {
      if (ch === "*" && next === "/") { blockComment = false; i++; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (ch === "\\") { escaped = true; continue; }
      if (ch === quote) quote = null;
      continue;
    }

    if (ch === "/" && next === "/") { lineComment = true; i++; continue; }
    if (ch === "/" && next === "*") { blockComment = true; i++; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; continue; }

    if (ch === "(" || ch === "[" || ch === "{") {
      stack.push({ char: ch, line });
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      const top = stack.pop();
      if (!top || top.char !== pairs[ch]) {
        findings.push({
          path,
          line,
          severity: "error",
          message: `Fechamento '${ch}' sem abertura correspondente${top ? ` (aberto '${top.char}' na linha ${top.line})` : ""}.`
        });
      }
    }
  }

  for (const open of stack.slice(-3)) {
    findings.push({
      path,
      line: open.line,
      severity: "error",
      message: `'${open.char}' aberto e não fechado.`
    });
  }

  if (quote) {
    findings.push({ path, line, severity: "warning", message: `String com ${quote} não terminada.` });
  }
  if (blockComment) {
    findings.push({ path, line, severity: "warning", message: "Comentário de bloco não terminado." });
  }

  return findings;
}

export function checkEmptyOrPlaceholder(path: string, content: string): CheckFinding[] {
  if (content.trim().length === 0) {
    return [{ path, line: 1, severity: "error", message: "Arquivo vazio." }];
  }
  if (/\b(TODO|FIXME|placeholder)\b/i.test(content) && CODE_EXTENSIONS.test(path)) {
    const line = content.split("\n").findIndex(text => /\b(TODO|FIXME|placeholder)\b/i.test(text)) + 1;
    return [{ path, line, severity: "error", message: "Marcador TODO/FIXME/placeholder no código." }];
  }
  return [];
}

/** Detecta conteúdo obviamente no arquivo errado (ex.: CSS dentro de .js). */
export function checkWrongFileContent(path: string, content: string): CheckFinding[] {
  const text = content.trim();
  const findings: CheckFinding[] = [];
  if (!text) return findings;

  // Corrupção vista em missões: "Styles.css:body { ... }" dentro de game.js
  const mislabeled = text.match(/^["'`]?[A-Za-z0-9_.\-/ ]+\.(css|html|js|ts|json)["'`]?:/i);
  if (mislabeled) {
    findings.push({ path, line: 1, severity: "error", message: `Conteúdo parece prefixado com nome de arquivo (${mislabeled[0].slice(0, 40)}). Arquivo corrompido.` });
  }

  if (/\.(js|mjs|cjs|jsx|ts|tsx)$/i.test(path)) {
    const looksCss = /(^|\n)\s*(body|html|:root|\*|canvas|button|#\w+|\.[\w-]+)\s*\{/.test(text)
      && /(margin|padding|color|background|font-family|display\s*:|position\s*:|overflow\s*:)/i.test(text)
      && !/(function\b|const\b|let\b|var\b|import\b|export\b|class\b|=>|document\.|window\.|addEventListener|console\.)/.test(text);
    if (looksCss) {
      findings.push({ path, line: 1, severity: "error", message: "Arquivo JS/TS contém CSS (conteúdo no arquivo errado)." });
    }
    const looksHtml = /^\s*<!doctype html|^\s*<html\b|^\s*<head\b|^\s*<body\b/i.test(text);
    if (looksHtml) {
      findings.push({ path, line: 1, severity: "error", message: "Arquivo JS/TS contém HTML (conteúdo no arquivo errado)." });
    }
  }

  if (/\.css$/i.test(path)) {
    const looksJs = /(function\b|const\b|let\b|var\b|import\b|export\b|document\.|window\.|addEventListener\s*\()/.test(text)
      && !/\{[^}]*:[^}]*;/.test(text.slice(0, 200));
    const looksHtml = /^\s*<!doctype html|^\s*<html\b/i.test(text);
    if (looksJs) findings.push({ path, line: 1, severity: "error", message: "Arquivo CSS contém JavaScript (conteúdo no arquivo errado)." });
    if (looksHtml) findings.push({ path, line: 1, severity: "error", message: "Arquivo CSS contém HTML (conteúdo no arquivo errado)." });
  }

  if (/\.html?$/i.test(path)) {
    const looksOnlyCss = /^\s*(body|html|:root|\*|[.#][\w-]+)\s*\{/.test(text) && !/<html|<!doctype|<head|<body|<script|<div/i.test(text);
    if (looksOnlyCss) findings.push({ path, line: 1, severity: "error", message: "Arquivo HTML contém só CSS (conteúdo no arquivo errado)." });
  }

  return findings;
}

/** Roda todas as checagens estáticas em um conjunto de arquivos. */
export function runStaticChecks(files: Record<string, string>): CheckFinding[] {
  const findings: CheckFinding[] = [];
  for (const [path, content] of Object.entries(files)) {
    if (content.length > MAX_FILE_CHARS) continue;
    findings.push(...checkConflictMarkers(path, content));
    findings.push(...checkJsonFile(path, content));
    findings.push(...checkDelimiters(path, content));
    findings.push(...checkEmptyOrPlaceholder(path, content));
    findings.push(...checkWrongFileContent(path, content));
  }

  // Erros primeiro, depois avisos; no máximo 40 para não inundar.
  return findings
    .sort((a, b) => (a.severity === b.severity ? a.path.localeCompare(b.path) : a.severity === "error" ? -1 : 1))
    .slice(0, 40);
}
