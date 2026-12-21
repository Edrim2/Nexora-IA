/**
 * NEXORA DEV INTELLIGENCE
 *
 * Sistema de desenvolvimento autônomo assistido.
 *
 * Módulos:
 * - DevBrain: coordenação das tarefas
 * - RepoAnalyzer: análise de repositórios
 * - CodeWriter: criação e edição de código
 * - Debugger: identificação de erros
 * - AutoFix: preparação de correções
 * - TestRunner: execução de testes autorizados
 * - GitHubConnector: integração com GitHub
 * - ProjectMemory: memória dos projetos
 */

export * from "./types.ts";
export * from "./paths.ts";
export * from "./diff.ts";
export { redactSecrets, scanTextForSecrets, containsSecret, SECRET_PATTERNS } from "./secrets.ts";
export type { SecretFinding as ScannedSecretFinding } from "./secrets.ts";
export * from "./WorkspaceFs.ts";
export * from "./MemoryWorkspace.ts";

export { RepoAnalyzer } from "./RepoAnalyzer.ts";
export { CodeWriter, EditError, applySearchReplace, applyLineEdits } from "./CodeWriter.ts";
export type { SearchReplaceEdit, LineRangeEdit, CodeWriterOptions } from "./CodeWriter.ts";
export { Debugger, debuggerEngine } from "./Debugger.ts";
export { AutoFix } from "./AutoFix.ts";
export type { CodeAssistant } from "./AutoFix.ts";
export { FunctionCodeAssistant } from "./FunctionCodeAssistant.ts";
export {
  TestRunner,
  UnavailableCommandRunner,
  LocalAgentBridgeRunner,
  DEFAULT_TEST_POLICY,
  checkCommandAuthorization
} from "./TestRunner.ts";
export type { TestPolicy, AuthorizationCheck } from "./TestRunner.ts";
export {
  GitHubConnector,
  FetchHttpClient,
  GitHubError,
  GITHUB_API_BASE,
  MINIMUM_TOKEN_PERMISSIONS,
  isValidBranchName
} from "./GitHubConnector.ts";
export type { HttpClient, HttpResponse, GitHubConnectorConfig } from "./GitHubConnector.ts";
export { ProjectMemory, MemoryMemoryStore, LocalStorageMemoryStore } from "./ProjectMemory.ts";
export { DevBrain, AgentControl, AgentStoppedError } from "./DevBrain.ts";
export { Verifier } from "./Verifier.ts";
export { DEV_MISSION_POLICY } from "./policies.ts";
export type { VerificationSummary, VerificationCheckResult, VerifierOptions } from "./Verifier.ts";
export { planVerification, describePlan } from "./verificationPlan.ts";
export type { VerificationCheck } from "./verificationPlan.ts";
export { runStaticChecks, checkJsonFile, checkDelimiters, checkConflictMarkers } from "./staticChecks.ts";
export type { CheckFinding } from "./staticChecks.ts";
export { parseTestReport } from "./testReport.ts";
export { buildPrReviewPrompt, formatPrReviewComment, PR_REVIEW_SYSTEM_PROMPT } from "./prReview.ts";
export type { PrReviewFile, PrReviewInput } from "./prReview.ts";
export type { TestReport } from "./testReport.ts";
export type { DevBrainOptions, ApplyMode, AgentState } from "./DevBrain.ts";
