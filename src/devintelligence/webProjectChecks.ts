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
