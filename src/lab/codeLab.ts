/**
 * Laboratório de código NEXORA — partes puras.
 *
 * Centraliza o que pode ser testado sem navegador: detecção de linguagem,
 * limites de saída, montagem do prompt de diagnóstico e leitura da resposta
 * da IA (explicação + código corrigido).
 */
export type LabLanguage = "javascript" | "shell";

export interface LabRun {
  language: LabLanguage;
  ok: boolean;
  output: string;
  error: string;
  durationMs: number;
  timedOut: boolean;
}

export interface AiDiagnosis {
  explanation: string;
  fixedCode: string | null;
}

export const LAB_LANGUAGES: ReadonlyArray<{ id: LabLanguage; label: string; hint: string }> = [
  { id: "javascript", label: "JavaScript", hint: "Roda no sandbox isolado do app (5 s)" },
  { id: "shell", label: "Shell Linux", hint: "Roda no terminal Linux embutido (BusyBox)" }
];

const MAX_OUTPUT = 60000;

export function truncateOutput(text: string, max = MAX_OUTPUT): string {
  if (text.length <= max) return text;
  return text.slice(0, max) + "\n…(saída truncada)";
}

/** Detecta a linguagem pelo nome do arquivo ou pelo conteúdo. */
export function detectLanguage(nameOrCode: string): LabLanguage {
  const value = nameOrCode.trim().toLowerCase();
  if (/\.(sh|bash|zsh)$/.test(value)) return "shell";
  if (/\.(js|mjs|cjs|jsx|json)$/.test(value)) return "javascript";
  if (value.startsWith("#!") && /(sh|bash)/.test(value.split("\n")[0])) return "shell";
  if (/^(ls|cat|cd|echo|mkdir|grep|find|pwd)\b/.test(value)) return "shell";
  return "javascript";
}

/** Junta saída padrão, erros e metadados para exibir e mandar para a IA. */
export function formatRun(run: LabRun): string {
  const parts: string[] = [];
  if (run.output.trim()) parts.push(run.output.trimEnd());
  if (run.error.trim()) parts.push(`[erro] ${run.error.trim()}`);
  parts.push(`[${run.ok ? "ok" : run.timedOut ? "tempo esgotado" : "falhou"} · ${run.durationMs} ms · ${run.language}]`);
  return truncateOutput(parts.join("\n"));
}

export function buildDiagnosisPrompt(input: {
  code: string;
  language: LabLanguage;
  output: string;
  error: string;
}): string {
  return [
    `Linguagem: ${input.language}`,
    "",
    "Código:",
    "```",
    input.code,
    "```",
    "",
    "Saída da execução:",
    input.output.trim() ? input.output : "(vazia)",
    input.error.trim() ? `Erro: ${input.error}` : "",
    "",
    "Explique o problema em no máximo 3 frases e devolva o código completo corrigido em um único bloco ```."
  ].join("\n");
}

/**
 * Lê a resposta da IA: o primeiro bloco ``` vira o código corrigido e o resto
 * vira a explicação. Sem bloco, a explicação é a resposta inteira.
 */
export function parseAiDiagnosis(text: string): AiDiagnosis {
  const clean = text.trim();
  if (!clean) return { explanation: "", fixedCode: null };

  const match = clean.match(/```[a-zA-Z0-9+#.-]*\n?([\s\S]*?)```/);
  if (!match) {
    return { explanation: truncateOutput(clean, 4000), fixedCode: null };
  }

  const fixedCode = match[1].replace(/\n$/, "");
  const explanation = (clean.slice(0, match.index ?? 0) + clean.slice((match.index ?? 0) + match[0].length))
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    explanation: truncateOutput(explanation, 4000),
    fixedCode: fixedCode.trim() ? fixedCode : null
  };
}


/** Linha do erro a partir da stack trace devolvida pelo sandbox. */
export function findErrorLine(error: string): number | null {
  const match = error.match(/<anonymous>:(\d+):(\d+)/)
    ?? error.match(/:(\d+):(\d+)\s*(?:\n|$)/)
    ?? error.match(/\bline (\d+)\b/i);
  if (!match) return null;
  const line = Number(match[1]);
  return Number.isFinite(line) && line > 0 ? line : null;
}

/** Trecho do código ao redor da linha do erro, com marcador. */
export function codeContext(code: string, line: number, radius = 2): string {
  const lines = code.split("\n");
  if (lines.length === 0 || line < 1) return "";
  const start = Math.max(0, line - 1 - radius);
  const end = Math.min(lines.length, line + radius);
  return lines.slice(start, end).map((text, offset) => {
    const number = start + offset + 1;
    return `${number === line ? ">" : " "} ${String(number).padStart(3, " ")} | ${text}`;
  }).join("\n");
}
