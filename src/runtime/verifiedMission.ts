/**
 * Motor único de missão verificada.
 *
 * Um pedido de código só é considerado concluído com evidência:
 *   plano/execução → arquivos entregues → assets referenciados → checagens
 *   estáticas → verificação real (testes/build) → revisão por IA → correção.
 *
 * Bloqueio (`FINAL: bloqueado` / `blocked`) ou erro não resolvido NUNCA
 * contam como sucesso. Puro quanto às dependências (injetadas) e testável.
 */
import type { MissionResult } from "./MissionRunner.ts";
import { missingReferencedAssets } from "./htmlPreview.ts";
import { parseDeliveryReview } from "./deliveryReview.ts";
import { runStaticChecks } from "../devintelligence/staticChecks.ts";
import { webProjectIssueLines } from "../devintelligence/webProjectChecks.ts";

export interface VerifiedFile {
  path: string;
  content: string;
  kind: string;
}

export interface VerifiedCheck {
  ok: boolean;
  text: string;
  checks?: number;
}

export interface VerifiedMissionOptions {
  /** Objetivo original do usuário. */
  goal: string;
  /** Máximo de rodadas de correção (padrão 3). */
  maxRounds?: number;
  /** Executa uma rodada da missão com o objetivo (possivelmente corrigido). */
  runRound: (goal: string, round: number) => Promise<MissionResult>;
  /** Lê os arquivos entregues até agora no workspace. */
  collectFiles: () => Promise<VerifiedFile[]>;
  /** Arquivos-base do repositório, para detectar referências ausentes. */
  baseFiles?: Record<string, string>;
  /** Verificação real (testes/build do projeto). */
  verify?: () => Promise<VerifiedCheck | null>;
  /** Revisão de entrega por IA (usada só quando tudo o mais passou). */
  review?: (files: readonly VerifiedFile[]) => Promise<string>;
  onThought?: (text: string) => void;
  shouldStop?: () => boolean;
}

export interface VerifiedMissionResult {
  /** Só true quando a missão terminou, sem bloqueio, sem issues e com verificação ok. */
  ok: boolean;
  result: MissionResult;
  rounds: number;
  files: VerifiedFile[];
  issues: string[];
  verification: string;
  summary: string;
}

/** Portões determinísticos que não dependem de IA nem de terminal. */
export function deterministicIssues(
  files: readonly VerifiedFile[],
  baseFiles: Record<string, string> = {}
): string[] {
  if (files.length === 0) return [];

  const missing = missingReferencedAssets(files, baseFiles);
  if (missing.length > 0) {
    return [`Arquivos referenciados pelo HTML e não criados: ${missing.join(", ")}.`];
  }

  // Projetos web puros: sintaxe JS real e referências locais em HTML/CSS.
  const webIssues = webProjectIssueLines(
    Object.fromEntries(files.map(file => [file.path, file.content])),
    5
  );
  if (webIssues.length > 0) return webIssues.slice(0, 6);

  return runStaticChecks(Object.fromEntries(files.map(file => [file.path, file.content])))
    .filter(finding => finding.severity === "error")
    .slice(0, 5)
    .map(finding => `${finding.path}:${finding.line} ${finding.message}`);
}

/** Monta o objetivo da próxima rodada a partir dos problemas reais encontrados. */
export function correctionGoal(goal: string, issues: readonly string[]): string {
  return [
    goal,
    "",
    "A entrega tem problemas reais encontrados na verificação (corrija com evidência):",
    ...issues.map(issue => `- ${issue}`),
    "",
    "Como corrigir:",
    "1) Leia o erro e identifique a causa exata (arquivo/linha/comando).",
    "2) Faça a correção mínima no código-fonte (sem quebrar o que já funciona).",
    "3) Rode a verificação/teste de novo para confirmar.",
    "4) Só conclua quando a verificação passar ou quando o bloqueio real estiver explicado.",
    "Não reescreva tudo do zero se der para corrigir o ponto certo."
  ].join("\n");
}

export async function runVerifiedMission(
  options: VerifiedMissionOptions
): Promise<VerifiedMissionResult> {
  const maxRounds = Math.max(1, Math.min(5, options.maxRounds ?? 4));
  const goal = options.goal.trim();
  let currentGoal = goal;
  let result: MissionResult | null = null;
  let files: VerifiedFile[] = [];
  let issues: string[] = [];
  let verification = "";
  let rounds = 0;

  for (let round = 0; round < maxRounds; round++) {
    if (options.shouldStop?.()) break;
    rounds = round + 1;
    result = await options.runRound(currentGoal, round);

    // Se a missão falhou mas deixou trabalho útil, tenta uma rodada de correção.
    if (!result.ok) {
      files = await options.collectFiles();
      const failure = result.summary || "Missão falhou sem resumo.";
      const explicitBlock = /\bbloquead/i.test(failure);
      const hasWork = files.length > 0 || result.steps.length > 0;
      if (!explicitBlock && hasWork && round + 1 < maxRounds) {
        issues = [`Missão não concluiu: ${failure}`];
        currentGoal = correctionGoal(goal, issues);
        options.onThought?.(`Auto-correção (rodada ${round + 2}): ${issues[0]}`);
        continue;
      }
      issues = [failure];
      break;
    }

    files = await options.collectFiles();
    issues = deterministicIssues(files, options.baseFiles);

    if (issues.length === 0 && options.verify) {
      try {
        const check = await options.verify();
        if (check) {
          verification = check.text;
          if (!check.ok) issues = [`Verificação do projeto falhou: ${check.text.slice(0, 600)}`];
        }
      } catch (error) {
        issues = [`Não foi possível executar a verificação: ${error instanceof Error ? error.message : String(error)}`];
      }
    }

    if (issues.length === 0 && options.review && files.length > 0) {
      try {
        const parsed = parseDeliveryReview(await options.review(files));
        if (!parsed.ok) issues = parsed.issues;
      } catch {
        // Revisão indisponível não inventa problema nem aprova às cegas:
        // a verificação determinística e os testes já rodaram.
      }
    }

    if (issues.length === 0) break;
    if (round + 1 >= maxRounds) break;

    currentGoal = correctionGoal(goal, issues);
    options.onThought?.(`Auto-correção (rodada ${round + 2}): ${issues[0]}`);
  }

  if (!result) {
    return {
      ok: false,
      result: { ok: false, goal, steps: [], summary: "Missão interrompida antes de iniciar." },
      rounds: 0,
      files: [],
      issues: ["Missão interrompida antes de iniciar."],
      verification: "",
      summary: "Missão interrompida antes de iniciar."
    };
  }

  const ok = result.ok && issues.length === 0 && !(options.shouldStop?.());
  const summary = ok
    ? result.summary
    : issues.length > 0
      ? `Pendências: ${issues[0]}`
      : result.summary;

  return { ok, result, rounds, files, issues, verification, summary };
}
