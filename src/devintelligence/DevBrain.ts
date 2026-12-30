import { AutoFix, type CodeAssistant } from "./AutoFix.ts";
import { CodeWriter } from "./CodeWriter.ts";
import { Debugger } from "./Debugger.ts";
import { ProjectMemory } from "./ProjectMemory.ts";
import { RepoAnalyzer } from "./RepoAnalyzer.ts";
import { TestRunner, type TestPolicy, DEFAULT_TEST_POLICY } from "./TestRunner.ts";
import type { CommandRunner } from "./types.ts";
import type {
  DetectedError,
  DevPlan,
  DevReport,
  FileChange,
  PlanStep,
  ReportStep,
  RepoAnalysis,
  TestRunSummary,
  WorkspaceFs
} from "./types.ts";
import { explainError } from "./friendlyExplanation.ts";
 
/**
 * DevBrain: coordenação das tarefas de desenvolvimento autônomo assistido.
 *
 * Ciclo:
 *   analisar -> planejar -> modificar -> executar testes autorizados ->
 *   analisar resultados -> corrigir -> repetir -> relatório final.
 *
 * Garantias:
 * - nenhum comando roda sem autorização explícita;
 * - nada é enviado ao GitHub (`githubPushed: false` sempre);
 * - toda alteração local vira `FileChange` com diff, `before` e `after`;
 * - sem motor de IA, `aiAssisted: false` e só heurísticas determinísticas;
 * - parada honesta: sem progresso, limite de iterações, pausa ou stop.
 */
 
export type ApplyMode = "apply" | "propose" | "dry-run";
 
export interface DevBrainOptions {
  /** Motor de IA opcional. Ausente = modo determinístico. */
  assistant?: CodeAssistant;
  /** `apply` grava; `propose` só gera diff; `dry-run` não grava. */
