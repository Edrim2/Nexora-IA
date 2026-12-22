/**
 * Revisão da entrega da missão.
 *
 * Mesmo com os arquivos certos, o código pode estar incompleto (jogo sem
 * controles, sem tiro, sem pontuação). Aqui montamos o prompt do revisor e
 * lemos a resposta. Puro e testável.
 */
export interface DeliveryFile {
  path: string;
  content: string;
}

const MAX_TOTAL = 12000;

export function buildDeliveryReviewPrompt(files: readonly DeliveryFile[], maxChars = MAX_TOTAL): string {
  const parts: string[] = [
    "Revise os arquivos entregues por uma missão de programação.",
    "Aponte SOMENTE problemas reais e objetivos: erro de sintaxe, arquivo referenciado que não existe,",
    "jogo sem controles/objetivo/fim, função usada e não definida, CSS não ligado, código incompleto.",
    "",
    "Arquivos:"
  ];

  let budget = maxChars;
  for (const file of files) {
    if (budget <= 0) break;
    const header = `--- ${file.path} ---\n`;
    const body = file.content.slice(0, Math.max(0, budget - header.length));
    parts.push(header + body);
    budget -= header.length + body.length;
  }

  parts.push(
    "",
    "Responda na primeira linha exatamente OK se a entrega estiver coerente e jogável.",
    "Caso contrário, liste no máximo 5 problemas, um por linha, começando com '-' e cite o arquivo."
  );

  return parts.join("\n");
}

export interface DeliveryReview {
  ok: boolean;
  issues: string[];
}

export function parseDeliveryReview(text: string): DeliveryReview {
  const clean = (text ?? "").trim();
  if (!clean) return { ok: false, issues: ["A revisão não retornou resposta."] };

  const firstLine = clean.split("\n")[0]?.trim() ?? "";
  if (/^OK\.?$/i.test(firstLine)) return { ok: true, issues: [] };

  const issues = clean
    .split("\n")
    .map(line => line.trim())
    .filter(line => /^[-*•]|^\d+[.)]/.test(line))
    .map(line => line.replace(/^[-*•]\s*|^\d+[.)]\s*/, "").slice(0, 300))
    .filter(Boolean)
    .slice(0, 5);

  return {
    ok: false,
    issues: issues.length > 0 ? issues : [clean.slice(0, 300)]
  };
}
