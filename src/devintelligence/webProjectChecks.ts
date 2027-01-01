/**
 * Checagens determinísticas para projetos web puros (HTML/CSS/JS).
 *
 * O `staticChecks` já valida delimitadores, JSON e conteúdo no arquivo errado.
 * Aqui entram as regras que dependem de mais de um arquivo e da sintaxe real
 * do JavaScript do navegador:
 *   - arquivo referenciado pelo HTML (script/link) que não foi criado;
 *   - erro de sintaxe em scripts JS clássicos (parse com `new Function`,
 *     que compila sem executar).
 *
 * Tudo é puro e seguro para rodar no app (browser) e nos testes (Node).
 */
import { htmlAssetStatus } from "../runtime/htmlPreview.ts";
import type { CheckFinding } from "./staticChecks.ts";

const MAX_PARSE_CHARS = 300_000;

/**
 * Valida sintaxe de JS clássico. Módulos ESM (import/export) e arquivos
 * TypeScript/JSX são ignorados para evitar falso positivo — o parse por
 * `new Function` não entende `import`/`export` nem tipos.
 */
export function checkJavaScriptSyntax(path: string, content: string): CheckFinding[] {
  if (!/\.js$/i.test(path)) return [];
  if (!content || content.length > MAX_PARSE_CHARS) return [];
  // ESM: import/export no início de linha (cobre a maioria dos módulos).
  if (/^\s*(import\s+[\w*{]|export\s+(default|const|let|var|function|class|\{))/m.test(content)) {
    return [];
  }
  // JSX/TS disfarçado de .js: não tenta parsear.
  if (/\b(interface|type)\s+\w+\s*[={<]|:\s*(string|number|boolean)\b/.test(content)) {
    return [];
  }

  try {
    // Compila como corpo de função: não executa o código.
    // eslint-disable-next-line no-new-func
    new Function(content);
    return [];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const lineMatch = message.match(/:(\d+)\b/);
    const line = lineMatch ? Number(lineMatch[1]) : 1;
    return [{
      path,
      line: Number.isFinite(line) && line > 0 ? line : 1,
      severity: "error",
      message: `Erro de sintaxe JavaScript: ${message}`
    }];
  }
}

const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

/**
 * Valida scripts JavaScript INLINE dentro de HTML (o caso do index.html
 * autocontido). Scripts com src= são checados como arquivo .js separado;
 * tipos não-JS (JSON, templates) são ignorados.
 */
export function checkInlineScripts(htmlPath: string, html: string): CheckFinding[] {
  const findings: CheckFinding[] = [];
  if (!/\.html?$/i.test(htmlPath) || !html) return findings;

  for (const match of html.matchAll(INLINE_SCRIPT)) {
    const attrs = match[1] ?? "";
    const code = match[2] ?? "";
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const typeMatch = attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i);
    const type = (typeMatch?.[1] ?? "").toLowerCase();
    if (type && !/javascript|ecmascript|module/i.test(type)) continue;
    if (!code.trim() || code.length > MAX_PARSE_CHARS) continue;
    // Mesmas exclusões do checador de .js: ESM/TS/JSX não são parseáveis aqui.
    if (/^\s*(import\s+[\w*{]|export\s+(default|const|let|var|function|class|\{))/m.test(code)) continue;
    if (/\b(interface|type)\s+\w+\s*[={<]|:\s*(string|number|boolean)\b/.test(code)) continue;

    // Linha de abertura da tag <script>; a primeira linha de código é a
    // seguinte. Motores JS nem sempre expõem a linha exata do erro de parse
    // (o Node, por exemplo, não traz), então citamos o início do bloco.
    const openTagEnd = (match.index ?? 0) + match[0].indexOf(">") + 1;
    const tagLine = html.slice(0, openTagEnd).split("\n").length;
    const firstCodeLine = tagLine + 1;

    try {
      // eslint-disable-next-line no-new-func
      new Function(code);
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      const messageLine = raw.match(/:(\d+)\b/)?.[1];
      const relative = Number(messageLine ?? 0);
      const line = Number.isFinite(relative) && relative >= 1 && /:\d+/.test(raw)
        ? tagLine + Math.max(0, relative - 2)
        : firstCodeLine;
      findings.push({
        path: htmlPath,
        line: Math.max(1, line),
        severity: "error",
        message: `Erro de sintaxe no script inline: ${raw.replace(/\s*\(?\d+:\d+\)?\s*$/, "")}`
      });
    }
  }
  return findings;
}

/** Referências locais de HTML (CSS/JS) que não existem no conjunto de arquivos. */
export function checkHtmlReferences(files: Record<string, string>): CheckFinding[] {
  const findings: CheckFinding[] = [];
  for (const [path, content] of Object.entries(files)) {
    if (!/\.html?$/i.test(path)) continue;
    let status: ReturnType<typeof htmlAssetStatus>;
    try {
      status = htmlAssetStatus(content, path, files);
    } catch {
      continue;
    }
    for (const reference of status.missing) {
      findings.push({
        path,
        line: 1,
        severity: "error",
        message: `Arquivo referenciado pelo HTML não foi criado: ${reference}`
      });
    }
  }
  return findings;
}

/** Todas as checagens web (sintaxe JS + referências HTML). */
export function runWebProjectChecks(files: Record<string, string>): CheckFinding[] {
  const findings: CheckFinding[] = [];
  for (const [path, content] of Object.entries(files)) {
    findings.push(...checkJavaScriptSyntax(path, content));
    findings.push(...checkInlineScripts(path, content));
  }
  findings.push(...checkHtmlReferences(files));

  // Dedup por arquivo+linha+mensagem.
  const seen = new Set<string>();
  return findings.filter(finding => {
    const key = `${finding.path}:${finding.line}:${finding.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Versão em linhas de texto pronta para alimentar prompt/correção. */
export function webProjectIssueLines(files: Record<string, string>, limit = 8): string[] {
  return runWebProjectChecks(files)
    .filter(finding => finding.severity === "error")
    .slice(0, limit)
    .map(finding => `${finding.path}:${finding.line} ${finding.message}`);
}
