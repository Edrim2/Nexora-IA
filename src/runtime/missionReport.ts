/**
 * Relatório de missão em Markdown: objetivo, plano, passos com saída real,
 * verificação e resumo. Puro e testável.
 */
export interface MissionReportStep {
  command: string;
  output: string;
  error?: string;
}

export interface MissionReportInput {
  goal: string;
  plan?: string;
  steps: readonly MissionReportStep[];
  summary: string;
  verification?: { ok: boolean; text: string } | null;
  repo?: string;
  at?: number;
}

const MAX_STEP_OUTPUT = 1500;
const MAX_VERIFICATION = 4000;

function clip(text: string, max: number): string {
  const clean = (text ?? "").trimEnd();
  return clean.length > max ? clean.slice(0, max) + "\n…(truncado)" : clean;
}

export function buildMissionReport(input: MissionReportInput): string {
  const at = input.at ?? Date.now();
  const lines: string[] = [
    "# Missão NEXORA",
    "",
    `- Data: ${new Date(at).toLocaleString()}`,
    input.repo ? `- Repositório: ${input.repo}` : "",
    `- Objetivo: ${input.goal.trim()}`,
    "",
    "## Plano",
    input.plan?.trim() ? input.plan.trim() : "(sem plano registrado)",
    "",
    `## Passos (${input.steps.length})`,
    ""
  ].filter(line => line !== "");

  if (input.steps.length === 0) lines.push("(nenhum passo executado)");

  input.steps.forEach((step, index) => {
    lines.push(`### ${index + 1}. \`${step.command}\``, "", "```");
    lines.push(clip(step.output, MAX_STEP_OUTPUT) || "(sem saída)");
    lines.push("```");
    if (step.error) lines.push("", `**Erro:** ${step.error}`);
    lines.push("");
  });

  if (input.verification) {
    lines.push(
      "## Verificação",
      input.verification.ok ? "Resultado: passou" : "Resultado: falhou",
      "",
      "```",
      clip(input.verification.text, MAX_VERIFICATION) || "(sem saída)",
      "```",
      ""
    );
  }

  lines.push("## Resumo", input.summary.trim() || "(sem resumo)");
  return lines.join("\n").trimEnd() + "\n";
}
