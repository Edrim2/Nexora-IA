import type { DetectedError, ErrorKind } from "./types.ts";

/**
 * Debugger: identificação de erros em saída de build/teste/logs.
 * Parsing determinístico — não usa IA e não inventa arquivo/linha.
 */

interface Rule {
  kind: ErrorKind;
  severity: DetectedError["severity"];
  pattern: RegExp;
  /** extrai {message, file, line, column, code} */
  extract(match: RegExpExecArray): Partial<DetectedError>;
}

const RULES: Rule[] = [
  // TypeScript: src/a.ts(1,5): error TS2322: message   |   src/a.ts:1:5 - error TS2322: message
  {
    kind: "typescript", severity: "error",
    pattern: /([^\s()]+\.[cm]?[jt]sx?)[(:](\d+)[,:](\d+)\)?\s*[-:]?\s*error\s+(TS\d+)\s*:\s*(.+)/g,
    extract: m => ({ file: clean(m[1]), line: num(m[2]), column: num(m[3]), code: m[4], message: m[5].trim() })
  },
  {
    kind: "typescript", severity: "error",
    pattern: /error\s+(TS\d+)\s*:\s*(.+)/g,
    extract: m => ({ code: m[1], message: m[2].trim() })
  },
  {
    kind: "typescript", severity: "warning",
    pattern: /warning\s+(TS\d+)\s*:\s*(.+)/g,
    extract: m => ({ code: m[1], message: m[2].trim() })
  },
  // Kotlin: e: file:///path/File.kt:1:2 message   |   w:
  {
    kind: "kotlin", severity: "error",
    pattern: /^e:\s*(?:file:\/\/)?([^\s:]+\.kts?):(\d+):(\d+)\s*(.+)$/gm,
    extract: m => ({ file: clean(m[1]), line: num(m[2]), column: num(m[3]), message: m[4].trim() })
  },
  {
    kind: "kotlin", severity: "warning",
    pattern: /^w:\s*(?:file:\/\/)?([^\s:]+\.kts?):(\d+):(\d+)\s*(.+)$/gm,
    extract: m => ({ file: clean(m[1]), line: num(m[2]), column: num(m[3]), message: m[4].trim() })
  },
  // Gradle
  {
    kind: "gradle", severity: "error",
    pattern: /^FAILURE:\s*(.+)$/gm,
    extract: m => ({ message: m[1].trim() })
  },
  {
    kind: "gradle", severity: "error",
    pattern: /^>\s*Task\s+([^\s]+)\s+FAILED$/gm,
    extract: m => ({ message: `Tarefa Gradle falhou: ${m[1]}`, code: m[1] })
  },
  {
    kind: "gradle", severity: "error",
    pattern: /Execution failed for task\s+'([^']+)'[^\n]*(?:\n>\s*(.+))?/g,
    extract: m => ({ message: `Execution failed for task '${m[1]}'${m[2] ? `: ${m[2].trim()}` : ""}`, code: m[1] })
  },
  {
    kind: "gradle", severity: "error",
    pattern: /^>\s*(.*(?:error|Error).+)$/gm,
    extract: m => ({ message: m[1].trim() })
  },
  // Kotlin/Java compile error sem prefixo e:
  {
    kind: "kotlin", severity: "error",
    pattern: /^([^\s:]+\.kts?):(\d+):(\d+):\s*error:\s*(.+)$/gm,
    extract: m => ({ file: clean(m[1]), line: num(m[2]), column: num(m[3]), message: m[4].trim() })
  },
  {
    kind: "kotlin", severity: "error",
    pattern: /^([^\s:]+\.java):(\d+):\s*error:\s*(.+)$/gm,
    extract: m => ({ file: clean(m[1]), line: num(m[2]), message: m[3].trim() })
  },
  // Android manifest / resources
  {
    kind: "android", severity: "error",
    pattern: /^(?:.*\/)?AndroidManifest\.xml:(\d+):\s*error:\s*(.+)$/gm,
    extract: m => ({ file: "AndroidManifest.xml", line: num(m[1]), message: m[2].trim() })
  },
  {
    kind: "android", severity: "error",
    pattern: /(?:resource|AAPT)[^\n]*error[^\n]*/gi,
    extract: m => ({ message: m[0].trim() })
  },
  // npm
  {
    kind: "npm", severity: "error",
    pattern: /npm ERR!\s*(?:code\s+)?([A-Z0-9_]+)?\s*(.+)/g,
    extract: m => ({ code: m[1] || undefined, message: m[2].trim() })
  },
  {
    kind: "npm", severity: "error",
    pattern: /npm error\s*(?:code\s+)?([A-Z0-9_]+)?\s*(.+)/gi,
    extract: m => ({ code: m[1] || undefined, message: m[2].trim() })
  },
  {
    kind: "npm", severity: "error",
    pattern: /ELIFECYCLE\s*(.+)/g,
    extract: m => ({ message: `npm ELIFECYCLE ${m[1].trim()}` })
  },
  // Node runtime
  {
    kind: "node", severity: "error",
    pattern: /(?:Cannot find module|Could not resolve|Module not found)\s*'?([^'\n]+)'?/g,
    extract: m => ({ kind: "module", message: m[0].trim() })
  },
  {
    kind: "module", severity: "error",
    pattern: /(Cannot find module\s+['"][^'"]+['"])/g,
    extract: m => ({ message: m[1].trim() })
  },
  {
    kind: "syntax", severity: "error",
    pattern: /\b(SyntaxError|ReferenceError|TypeError|RangeError|URIError|EvalError):\s*(.+)/g,
    extract: m => ({ message: `${m[1]}: ${m[2].trim()}` })
  },
  {
    kind: "node", severity: "error",
    pattern: /\bat\s+(?:.*\()?([^\s()]+):(\d+):(\d+)\)?/g,
    extract: m => ({ file: clean(m[1]), line: num(m[2]), column: num(m[3]), message: `at ${m[1]}:${m[2]}:${m[3]}` })
  },
  // Test runners
  {
    kind: "test", severity: "error",
    pattern: /(?:AssertionError|assert\.fail|AssertionFailedError)[:\s]*(.*)/g,
    extract: m => ({ message: `AssertionError${m[1] ? `: ${m[1].trim()}` : ""}` })
  },
  {
    kind: "test", severity: "error",
    pattern: /^\s*(?:✕|×|✗|not ok \d+\s*-\s*)(.+)$/gm,
    extract: m => ({ message: m[1].trim() })
  },
  {
    kind: "test", severity: "error",
    pattern: /^\s*(\d+)\s+(?:tests?\s+)?failed[,.\s]/gmi,
    extract: m => ({ message: `${m[1]} teste(s) falharam` })
  },
  // Genérico
  {
    kind: "unknown", severity: "error",
    pattern: /^(?:error|ERROR)\s*[:\-]\s*(.+)$/gm,
    extract: m => ({ message: m[1].trim() })
  }
];

function num(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function clean(file: string | undefined): string | undefined {
  if (!file) return undefined;
  return file.replace(/^file:\/\//, "").replace(/^[a-zA-Z]:/, m => m);
}

/** Remove duplicatas; mantém a versão com mais informação (arquivo/linha). */
function dedupe(errors: DetectedError[]): DetectedError[] {
  // Primeiro as mais específicas.
  const sorted = [...errors].sort((a, b) => richness(b) - richness(a));
  const seen = new Set<string>();
  const out: DetectedError[] = [];
  for (const error of sorted) {
    const key = `${error.kind}|${error.code ?? ""}|${error.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(error);
  }
  // Restaura ordem de aparição aproximada.
  return out.sort((a, b) => errors.indexOf(a) - errors.indexOf(b));
}

function richness(error: DetectedError): number {
  let score = 0;
  if (error.file) score += 2;
  if (error.line !== undefined) score += 1;
  if (error.column !== undefined) score += 1;
  if (error.code) score += 1;
  return score;
}

export class Debugger {
  /** Extrai erros de uma saída de build/teste/log. */
  detect(output: string): DetectedError[] {
    if (!output) return [];
    const errors: DetectedError[] = [];

    for (const rule of RULES) {
      const re = new RegExp(rule.pattern.source, rule.pattern.flags.includes("g") ? rule.pattern.flags : rule.pattern.flags + "g");
      let match: RegExpExecArray | null;
      while ((match = re.exec(output)) !== null) {
        const raw = match[0];
        const extracted = rule.extract(match);
        errors.push({
          kind: extracted.kind ?? rule.kind,
          severity: extracted.severity ?? rule.severity,
          message: extracted.message ?? raw.trim(),
          file: extracted.file,
          line: extracted.line,
          column: extracted.column,
          code: extracted.code,
          raw
        });
        if (match.index === re.lastIndex) re.lastIndex++;
      }
    }

    return dedupe(errors).filter(e => e.message.length > 0);
  }

  /** Erros reais (severity error). */
  errors(output: string): DetectedError[] {
    return this.detect(output).filter(e => e.severity === "error");
  }

  /** `true` se a saída indica falha. Conservador. */
  indicatesFailure(output: string, exitCode: number | null): boolean {
    if (exitCode !== null && exitCode !== 0) return true;
    return this.errors(output).length > 0;
  }

  /** Resumo legível. */
  summarize(errors: DetectedError[]): string {
    if (errors.length === 0) return "Nenhum erro detectado.";
    const lines = errors.slice(0, 20).map(error => {
      const location = error.file
        ? `${error.file}${error.line ? `:${error.line}` : ""}${error.column ? `:${error.column}` : ""}`
        : "local desconhecido";
      const code = error.code ? `[${error.code}] ` : "";
      return `- ${error.kind} ${code}${location}: ${error.message}`;
    });
    const extra = errors.length > 20 ? `\n... e mais ${errors.length - 20} erro(s).` : "";
    return lines.join("\n") + extra;
  }
}

export const debuggerEngine = new Debugger();
