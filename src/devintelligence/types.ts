/**
 * NEXORA DEV INTELLIGENCE — tipos centrais.
 *
 * Sistema de desenvolvimento autônomo assistido.
 * Toda operação que altera arquivos gera um registro; nada é enviado ao
 * GitHub sem autorização explícita; nenhum token é persistido.
 */

export type Severity = "error" | "warning" | "info";

// ---------------------------------------------------------------- workspace

export interface FileStat {
  path: string;
  kind: "file" | "dir";
  size: number;
  updatedAt: number;
}

export interface TreeNode {
  name: string;
  path: string;
  kind: "file" | "dir";
  children?: TreeNode[];
  size?: number;
}

/** Porta de sistema de arquivos. Implementada por memória, Capacitor, Node. */
export interface WorkspaceFs {
  list(dir?: string): Promise<FileStat[]>;
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  rename(from: string, to: string): Promise<void>;
  /** Raiz do workspace. Caminhos são sempre relativos a ela. */
  readonly root: string;
}

// ------------------------------------------------------------------- change

export type ChangeKind = "create" | "update" | "delete" | "rename";

export interface FileChange {
  id: string;
  kind: ChangeKind;
  /** Caminho afetado (destino, no caso de rename). */
  path: string;
  /** Caminho de origem no caso de rename. */
  from?: string;
  /** Conteúdo anterior; `null` se o arquivo não existia. */
  before: string | null;
  /** Conteúdo novo; `null` se foi removido. */
  after: string | null;
  /** Diff unificado legível. */
  diff: string;
  at: number;
  author: "agent" | "user";
  message?: string;
}

export interface PendingChange {
  kind: ChangeKind;
  path: string;
  from?: string;
  after?: string | null;
  message?: string;
}

// ------------------------------------------------------------------- memory

export type MemoryKind =
  | "fact"
  | "note"
  | "repo"
  | "report"
  | "change"
  | "error"
  | "test"
  | "decision";

export interface MemoryEntry {
  id: string;
  project: string;
  kind: MemoryKind;
  text: string;
  tags: string[];
  createdAt: number;
  data?: Record<string, unknown>;
}

export interface MemoryStore {
  load(): Promise<MemoryEntry[]>;
  save(entries: MemoryEntry[]): Promise<void>;
}

// --------------------------------------------------------------------- plan

export type PlanStepKind =
  | "analyze"
  | "read"
  | "edit"
  | "create"
  | "delete"
  | "test"
  | "fix"
  | "build"
  | "report"
  | "ask";

export type PlanStepStatus =
  | "pending"
  | "running"
  | "done"
  | "failed"
  | "skipped"
  | "blocked";

export interface PlanStep {
  id: string;
  kind: PlanStepKind;
  title: string;
  detail?: string;
  /** Caminhos relevantes. */
  paths?: string[];
  status: PlanStepStatus;
  error?: string;
}

export interface DevPlan {
  goal: string;
  summary: string;
  steps: PlanStep[];
  createdAt: number;
  /** `true` se o plano foi gerado por IA; `false` se é heurístico. */
  aiGenerated: boolean;
  risks: string[];
}

// -------------------------------------------------------------------- tests

export interface CommandResult {
  command: string;
  cwd: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  truncated: boolean;
  status: "ok" | "failed" | "unavailable" | "not-authorized";
  reason?: string;
}

/** Porta de execução de comandos. Sem implementação no navegador puro. */
export interface CommandRunner {
  /** `true` se há um executor real (ex.: Nexora Dev Core local). */
  available(): Promise<boolean>;
  run(
    command: string,
    options: {
      cwd: string;
      /** Obrigatório. Sem `true`, nada é executado. */
      authorized: boolean;
      timeoutMs?: number;
      env?: Record<string, string>;
    }
  ): Promise<CommandResult>;
}

export interface TestPlan {
  id: string;
  command: string;
  cwd: string;
  kind: "unit" | "typecheck" | "build" | "lint" | "unknown";
  reason: string;
  source: string;
}

export interface TestResult {
  plan: TestPlan;
  result: CommandResult;
  /** Erros detectados pelo `Debugger` na saída. */
  errors: DetectedError[];
}

export interface TestRunSummary {
  results: TestResult[];
  passed: number;
  failed: number;
  total: number;
  status: "ok" | "failed" | "unavailable" | "not-authorized";
  durationMs: number;
}

// -------------------------------------------------------------------- error

export type ErrorKind =
  | "typescript"
  | "kotlin"
  | "gradle"
  | "npm"
  | "node"
  | "test"
  | "syntax"
  | "module"
  | "android"
  | "unknown";

export interface DetectedError {
  kind: ErrorKind;
  severity: Severity;
  message: string;
  file?: string;
  line?: number;
  column?: number;
  raw: string;
  /** Código do diagnóstico quando existe (ex.: TS6133, ERESOLVE). */
  code?: string;
}

// ---------------------------------------------------------------------- fix

export interface FixProposal {
  id: string;
  /** Erro que originou a correção. */
  error: DetectedError;
  /** Caminho alvo. */
  path: string;
  /** `null` se o arquivo não pôde ser lido. */
  before: string | null;
  after: string | null;
  diff: string;
  /** Explicação curta. */
  rationale: string;
  /** `deterministic` = regra local; `ai` = gerada pelo motor; `human` = precisa de pessoa. */
  source: "deterministic" | "ai" | "human";
  /** Risco estimado. */
  risk: "low" | "medium" | "high";
  /** `true` se deve pedir confirmação humana antes de aplicar. */
  requiresApproval: boolean;
  /** `false` quando não foi possível propor alteração. */
  applicable: boolean;
}

// --------------------------------------------------------------------- repo

export interface ManifestInfo {
  path: string;
  kind:
    | "package.json"
    | "package-lock.json"
    | "yarn.lock"
    | "pnpm-lock.yaml"
    | "build.gradle"
    | "settings.gradle"
    | "gradle.properties"
    | "tsconfig.json"
    | "capacitor.config.ts"
    | "AndroidManifest.xml"
    | "CMakeLists.txt"
    | "Cargo.toml"
    | "pyproject.toml"
    | "requirements.txt"
    | "unknown";
  /** Conteúdo real (truncado). */
  raw: string;
  /** Campos extraídos quando possível. */
  name?: string;
  version?: string;
  scripts?: Record<string, string>;
}

export interface LanguageStat {
  language: string;
  files: number;
  bytes: number;
}

export interface SecretFinding {
  kind: string;
  path: string;
  line: number;
  /** Trecho REDIGIDO. Nunca o segredo em claro. */
  excerpt: string;
}

export interface RepoAnalysis {
  root: string;
  totalFiles: number;
  totalDirectories: number;
  totalBytes: number;
  languages: LanguageStat[];
  manifests: ManifestInfo[];
  packageManager: string | null;
  scripts: Record<string, string>;
  testCommands: string[];
  buildCommands: string[];
  lintCommands: string[];
  entryPoints: string[];
  structure: TreeNode;
  readme: string | null;
  hasGit: boolean;
  hasLockfile: boolean;
  todoCount: number;
  secretFindings: SecretFinding[];
  /** Arquivos ignorados (node_modules, dist, .git...). */
  excluded: string[];
  generatedAt: number;
}

// ------------------------------------------------------------------- report

export type AgentState =
  | "idle"
  | "running"
  | "paused"
  | "stopped"
  | "done"
  | "error";

export type ReportStatus = "done" | "partial" | "failed" | "stopped" | "blocked";

export interface ReportStep {
  at: number;
  phase: string;
  message: string;
  data?: Record<string, unknown>;
}

export interface DevReport {
  goal: string;
  status: ReportStatus;
  startedAt: number;
  finishedAt: number;
  durationMs: number;
  /** `true` se houve motor de IA; `false` = só heurísticas determinísticas. */
  aiAssisted: boolean;
  analysis: RepoAnalysis | null;
  plan: DevPlan | null;
  steps: ReportStep[];
  changes: FileChange[];
  tests: TestRunSummary[];
  iterations: number;
  /** Itens que exigem decisão humana. */
  needsHuman: string[];
  notes: string[];
  /** Nada foi enviado ao GitHub. */
  githubPushed: false;
}

// ---------------------------------------------------------------------- git

export interface GitHubRepository {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  private: boolean;
  defaultBranch: string;
  description: string | null;
  htmlUrl: string;
  cloneUrl: string;
  updatedAt: string;
  permissions?: { admin: boolean; push: boolean; pull: boolean };
}

export interface GitHubUser {
  login: string;
  name: string;
  avatarUrl: string;
}

export interface GitHubPullRequest {
  number: number;
  title: string;
  state: string;
  htmlUrl: string;
  head: string;
  base: string;
  user: string;
  body: string;
  draft: boolean;
  merged: boolean;
}

export interface GitHubIssue {
  number: number;
  title: string;
  state: string;
  htmlUrl: string;
  body: string;
  labels: string[];
  user: string;
  isPullRequest: boolean;
}

export interface PreparedCommitFile {
  path: string;
  /** `null` = remoção. */
  content: string | null;
  mode: "100644" | "100755";
}

export interface PreparedCommit {
  owner: string;
  repo: string;
  branch: string;
  baseSha: string;
  message: string;
  files: PreparedCommitFile[];
  /** Diff legível de tudo que será enviado. */
  diff: string;
  author?: { name: string; email: string };
  /** Sem autorização explícita, `push()` recusa. */
  requiresAuthorization: true;
  createdAt: number;
}

export class AuthorizationRequiredError extends Error {
  constructor(action: string) {
    super(
      `Autorização explícita necessária para ${action}. ` +
      `Nenhuma alteração foi enviada ao GitHub.`
    );
    this.name = "AuthorizationRequiredError";
  }
}
