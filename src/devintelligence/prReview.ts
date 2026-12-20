/**
 * Revisão de Pull Request pela NEXORA: monta o prompt a partir do PR e dos
 * patches dos arquivos, e formata o comentário que será publicado.
 * Puro e testável (a chamada da IA e do GitHub fica na interface).
 */
export interface PrReviewInput {
  number: number;
  title: string;
  body?: string;
  head?: string;
  base?: string;
}

export interface PrReviewFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  patch: string;
}

export const PR_REVIEW_SYSTEM_PROMPT =
  "Você é a NEXORA revisando um Pull Request de código. " +
  "Seja objetiva, em português. Aponte somente problemas reais (bugs, riscos, regressões, testes faltando). " +
  "Se não houver problema relevante, diga isso claramente. Nunca invente arquivos ou linhas.";

const MAX_DIFF_CHARS = 12000;
const MAX_BODY_CHARS = 2000;

export function buildPrReviewPrompt(
  pr: PrReviewInput,
  files: readonly PrReviewFile[],
  maxChars = MAX_DIFF_CHARS
): string {
  const blocks: string[] = [];
  let budget = maxChars;

  for (const file of files) {
    if (budget <= 0) break;
    const header = `--- ${file.path} (${file.status}, +${file.additions}/-${file.deletions}) ---\n`;
    const patch = (file.patch ?? "").slice(0, Math.max(0, budget - header.length));
    if (!patch.trim()) continue;
    blocks.push(header + patch);
    budget -= header.length + patch.length;
  }

  return [
    `Pull Request #${pr.number}: ${pr.title}`,
    pr.head && pr.base ? `Branch: ${pr.head} → ${pr.base}` : "",
    pr.body?.trim() ? `Descrição: ${pr.body.slice(0, MAX_BODY_CHARS)}` : "",
    blocks.length > 0 ? "Diff dos arquivos:" : "Nenhum patch disponível.",
    blocks.join("\n\n"),
    "",
    "Revise: liste bugs reais, riscos e sugestões concretas (com arquivo quando possível). " +
    "Se estiver bom, diga isso. Seja breve."
  ].filter(Boolean).join("\n");
}

export function formatPrReviewComment(text: string): string {
  const clean = text.trim();
  return `**Revisão NEXORA**\n\n${clean}`;
}
