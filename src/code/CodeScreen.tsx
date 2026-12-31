import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowUp, Bot, Check, ChevronRight, Cpu, FileText, FolderSync, GitBranch,
  GitCommit, GitPullRequest, HardDrive, Play, Plus, RefreshCw, Save, Search,
  Shield, Sparkles, Square, TerminalSquare, UploadCloud, X, Zap, Menu,
  Eye, EyeOff, Copy, Download, KeyRound, RotateCcw, FolderGit2, ListChecks,
  Pause, Trash2, Upload
} from "lucide-react";

import { CODE_MAX_PRESET, codeSession, type CodeSessionState } from "./codeSession.ts";
import { buildCodeFeed, type CodeFeedItem } from "./codeFeed.ts";
import { linuxVm } from "../studio/linuxVm.ts";
import { getModelForProvider, getAiCore, loadAiSettings, generateWithAi } from "../ai/aiSettings.ts";
import { useAiSettings } from "../ai/useAiSettings.ts";
import { listProjects, createProject, updateProject, saveProjects, type Project } from "../studio/projects.ts";
import { LinuxVmCommandRunner } from "../studio/linuxVmRunner.ts";
import { LinuxTerminal } from "../studio/LinuxTerminal.tsx";
import { formatAuditTime, loadAudit, appendAudit, type AuditEntry, type AuditKind } from "../runtime/auditLog.ts";

import {
  DevBrain, FunctionCodeAssistant, GitHubConnector, LocalAgentBridgeRunner,
  MemoryWorkspace, ProjectMemory, RepoAnalyzer, TestRunner, unifiedDiff,
  type CommandRunner, type DevReport, type FileChange, type GitHubRepository,
  type PreparedCommit, type RepoAnalysis, type TestRunSummary
} from "../devintelligence/index.ts";
import {
  applyPushedRemoteFile, buildFileCommitChanges, defaultCommitMessage,
  filterRemoteFiles, hasRemoteChanges, type RemoteFileEdit, type RemoteTreeEntry
} from "../devintelligence/githubFileEdit.ts";
import { buildPullRequestPayload } from "../devintelligence/autonomousHelper.ts";
import type { AgentState } from "../devintelligence/DevBrain.ts";
import { explainError } from "../devintelligence/friendlyExplanation.ts";
import { nexoraRuntime } from "../runtime/Runtime.ts";
import {
  runMission, type MissionEvent, type MissionResult, type MissionResume
} from "../runtime/MissionRunner.ts";
import { buildMissionReport } from "../runtime/missionReport.ts";
import { createVmMissionTerminal } from "../runtime/vmMissionTerminal.ts";
import { importRepoToVm as importRepoToVmFromGitHub } from "../runtime/githubWorkspace.ts";
import { loadAutonomy, saveAutonomy, type AutonomyConfig } from "../runtime/autonomy.ts";
import { verifyWorkspace, type WorkspaceVerification } from "../runtime/verifyWorkspace.ts";
import { planVerification } from "../devintelligence/verificationPlan.ts";
import { runStaticChecks } from "../devintelligence/staticChecks.ts";
import { Verifier } from "../devintelligence/Verifier.ts";
import { runTeamMission, type TeamFileWorkspace } from "../runtime/teamMission.ts";
import Tools from "../tools/Tools.tsx";

function createVmFilesWorkspace(initial: Record<string, string>): TeamFileWorkspace {
  const known = new Set(Object.keys(initial));
  return {
    read: path => linuxVm.readWorkspaceFile(path),
    write: async (path, content) => {
      await linuxVm.writeWorkspaceFile(path, content);
      known.add(path);
    },
    list: () => [...known]
  };
}
import { appFetch } from "../app/capacitorFetch.ts";
import { useDialog } from "../app/dialogs.tsx";
import { trimHistory, CHAT_DEFAULT_MAX_TOKENS } from "../ai/localAiContract.ts";
import { cleanRepoName } from "../runtime/repoName.ts";
import { addRepoMemory, loadRepoMemory, repoKey } from "../runtime/repoMemory.ts";
import { buildRepoContext, formatRepoMemory } from "../runtime/repoContext.ts";
import { loadRepoConventions } from "../runtime/repoConventions.ts";
import { formatLessons, lessonsForScope, loadLessons, findLessons, addLesson, saveLessons } from "../runtime/lessons.ts";

const DEVCORE_KEY = "nexora.devcore.url";
const VERIFY_KEY = "nexora.verify.command";
const LAST_MISSION_KEY = "nexora.mission.last.v1";
const CHECKPOINT_KEY = "nexora.mission.checkpoint.v1";

interface ImportedRepo {
  owner: string;
  repo: string;
  branch: string;
  files: Record<string, string>;
}

interface MissionCheckpointState {
  goal: string;
  repo: string;
  at: number;
  plan: string;
  steps: Array<{ step: number; command: string; output: string; error?: string }>;
  lastOutput: string;
}

interface LastMission {
  at: number;
  goal: string;
  plan: string;
  summary: string;
  repo: string;
  steps: Array<{ command: string; output: string; error?: string }>;
}

function readLastMission(): LastMission | null {
  try {
    const raw = localStorage.getItem(LAST_MISSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastMission;
    return typeof parsed?.goal === "string" ? parsed : null;
  } catch {
    return null;
  }
}

function readCheckpoint(): MissionCheckpointState | null {
  try {
    const raw = localStorage.getItem(CHECKPOINT_KEY);
    return raw ? JSON.parse(raw) as MissionCheckpointState : null;
  } catch {
    return null;
  }
}

type SideTab = "agent" | "files" | "tests" | "delivery" | "linux" | "diagnostic" | "github" | "settings" | "preview";

const QUICK_ACTIONS = [
  "explique este arquivo",
  "refatore este código",
  "escreva testes para o projeto",
  "corrija os testes que estão falhando",
  "revise o diff e aponte bugs"
];

const STATUS_LABEL: Record<CodeSessionState["status"], string> = {
  idle: "pronta",
  running: "trabalhando",
  "awaiting-approval": "aguardando aprovação",
  paused: "pausada",
  done: "concluída",
  error: "erro"
};

function useCodeSession(): CodeSessionState {
  return useSyncExternalStore(
    codeSession.subscribe,
    () => codeSession.getState()
  );
}

export default function CodeScreen() {
  const dialog = useDialog();
  const state = useCodeSession();
  const { settings } = useAiSettings();
  const [projects, setProjects] = useState<Project[]>(() => listProjects());
  const [sideTab, setSideTab] = useState<SideTab>("agent");
  const [goal, setGoal] = useState(state.goal);
  const [repoUrl, setRepoUrl] = useState("");
  const [branchInput, setBranchInput] = useState("");
  const [importMsg, setImportMsg] = useState("");
  const [busy, setBusy] = useState("");
  const [attachments, setAttachments] = useState<Array<{ name: string; content: string }>>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Workspace / arquivos
  const [files, setFiles] = useState<Record<string, string>>(state.baseFiles);
  const [selectedFile, setSelectedFile] = useState<string | null>("");
  const [editorValue, setEditorValue] = useState("");
  const [editorNote, setEditorNote] = useState("");

  useEffect(() => {
    setGoal(state.goal);
  }, [state.goal]);

  const running = state.status === "running" || state.status === "awaiting-approval";

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  useEffect(() => {
    if (Object.keys(state.baseFiles).length > 0 && Object.keys(files).length === 0) {
      setFiles(state.baseFiles);
    }
  }, [state.baseFiles, files]);

  useEffect(() => {
    if (!selectedFile) {
      const first = Object.keys(files)[0];
      if (first) setSelectedFile(first);
    }
  }, [files, selectedFile]);

  useEffect(() => {
    setEditorValue(selectedFile ? files[selectedFile] ?? "" : "");
  }, [selectedFile, files]);

  async function refreshFiles() {
    setBusy("files");
    try {
      const current = await linuxVm.pullFromVm();
      setFiles(current);
    } catch {
      setFiles(state.baseFiles);
    } finally {
      setBusy("");
    }
  }

  async function saveFile() {
    if (!selectedFile) return;
    setBusy("save");
    try {
      await linuxVm.writeWorkspaceFile(selectedFile, editorValue);
      setFiles(previous => ({ ...previous, [selectedFile]: editorValue }));
      setEditorNote(`Salvo em /workspace/${selectedFile}.`);
    } catch (error) {
      setEditorNote(error instanceof Error ? error.message : "Falha ao salvar.");
    } finally {
      setBusy("");
    }
  }

  async function importRepoCode() {
    if (!repoUrl.trim()) return;
    setBusy("import");
    setImportMsg("");
    try {
      const message = await codeSession.importRepo(repoUrl);
      setImportMsg(message);
      setRepoUrl("");
    } catch (error) {
      setImportMsg(error instanceof Error ? error.message : "Falha ao importar.");
    } finally {
      setBusy("");
    }
  }

  async function run() {
    if (!goal.trim()) return;
    setSideTab("agent");
    setBusy("run");

    const extra = attachments.length > 0
      ? `\n\nContexto anexado pelo usuário:\n\n${attachments.map(file => `--- ${file.name} ---\n${file.content}`).join("\n\n")}`
      : "";
    try {
      await codeSession.run(`${goal}${extra}`);
      setAttachments([]);
    } catch (error) {
      setImportMsg(error instanceof Error ? error.message : "Falha ao executar.");
    } finally {
      setBusy("");
    }
  }

  async function attachFiles(list: FileList | null) {
    if (!list) return;
    const next: Array<{ name: string; content: string }> = [];
    for (const file of Array.from(list).slice(0, 5)) {
      if (file.size > 200_000) continue;
      try { next.push({ name: file.name, content: await file.text() }); } catch { /* ignora */ }
    }
    setAttachments(previous => [...previous, ...next].slice(0, 5));
  }

  async function verify() {
    setBusy("verify");
    try {
      await codeSession.verify();
      setSideTab("tests");
    } finally {
      setBusy("");
    }
  }

  async function publish() {
    setBusy("publish");
    try {
      await codeSession.publish();
      setSideTab("delivery");
    } catch { /* mensagem já vai para o estado */ } finally {
      setBusy("");
    }
  }

  // ============================================================
  // MISSÃO (fluxo autônomo com pensamento visível)
  // ============================================================

  const [projectId, setProjectId] = useState<string>("");
  const [imported, setImported] = useState<ImportedRepo | null>(null);
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoMsg, setRepoMsg] = useState("");
  const [prs, setPrs] = useState<Array<{ number: number; title: string; htmlUrl: string; state: string }>>([]);
  const [issues, setIssues] = useState<Array<{ number: number; title: string; htmlUrl: string }>>([]);
  const [githubBusy, setGithubBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState("");
  const [reviewPr, setReviewPr] = useState<{ number: number; title: string; htmlUrl: string } | null>(null);
  const [reviewText, setReviewText] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewMsg, setReviewMsg] = useState("");
  const [mergeConfirm, setMergeConfirm] = useState<number | null>(null);
  const [issueBusy, setIssueBusy] = useState(false);
  const [issueMsg, setIssueMsg] = useState("");
  const [pushReview, setPushReview] = useState<{ text: string; ok: boolean } | null>(null);

  const [missionRunning, setMissionRunning] = useState(false);
  const [teamRunning, setTeamRunning] = useState(false);
  const [events, setEvents] = useState<Array<{ type: string; text: string; step?: number }>>([]);
  const [mission, setMission] = useState<MissionResult | null>(null);
  const [missionError, setMissionError] = useState("");
  const [lastMission, setLastMission] = useState<LastMission | null>(() => readLastMission());
  const [checkpoint, setCheckpoint] = useState<MissionCheckpointState | null>(() => readCheckpoint());
  const [missionPlan, setMissionPlan] = useState("");
  const [conventionsDraft, setConventionsDraft] = useState("");
  const [lessons, setLessons] = useState(() => loadLessons());
  const [pendingCommand, setPendingCommand] = useState<string | null>(null);
  const commandResolver = useRef<((approved: boolean) => void) | null>(null);
  const [diffs, setDiffs] = useState<Array<{ path: string; diff: string }>>([]);
  const [autonomy, setAutonomy] = useState<AutonomyConfig>(() => loadAutonomy());
  const stopRef = useRef(false);

  const [devCoreUrl, setDevCoreUrl] = useState(() => localStorage.getItem(DEVCORE_KEY) ?? "");
  const [verifyCommand, setVerifyCommand] = useState(() => localStorage.getItem(VERIFY_KEY) ?? "");
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verification, setVerification] = useState<WorkspaceVerification | null>(null);
  const [verifyError, setVerifyError] = useState("");
  const [workspaceFiles, setWorkspaceFiles] = useState<Record<string, string> | null>(null);

  const [audit, setAudit] = useState<AuditEntry[]>(() => loadAudit());
  const [autoPublish, setAutoPublish] = useState(() => localStorage.getItem("nexora.autoPublish") === "true");
  const [executor, setExecutor] = useState<"vm" | "devcore">(
    () => (localStorage.getItem("nexora.mission.executor") === "devcore" ? "devcore" : "vm")
  );
  const [publishRequested, setPublishRequested] = useState(0);
  const githubToken = settings.githubToken;

  useEffect(() => { saveProjects(listProjects()); setProjects(listProjects()); }, []);
  useEffect(() => {
    if (!projectId && projects.length > 0) setProjectId(projects[0].id);
  }, [projectId, projects]);
  useEffect(() => {
    try { localStorage.setItem(DEVCORE_KEY, devCoreUrl); } catch { /* noop */ }
  }, [devCoreUrl]);
  useEffect(() => {
    try { localStorage.setItem(VERIFY_KEY, verifyCommand); } catch { /* noop */ }
  }, [verifyCommand]);

  const activeRepoId = imported ? repoKey(imported.owner, imported.repo) : "";
  useEffect(() => {
    setConventionsDraft(activeRepoId ? loadRepoConventions(activeRepoId) : "");
  }, [activeRepoId]);

  const project = useMemo(
    () => projects.find(item => item.id === projectId) ?? projects[0] ?? null,
    [projects, projectId]
  );

  const filesForChecks = useMemo(
    () => workspaceFiles ?? imported?.files ?? project?.files ?? state.baseFiles ?? {},
    [workspaceFiles, imported, project, state.baseFiles]
  );
  const staticFindings = useMemo(() => runStaticChecks(filesForChecks), [filesForChecks]);
  const plannedChecks = useMemo(() => {
    const plan = planVerification(filesForChecks);
    const extra = verifyCommand.trim();
    if (extra && !plan.some(check => check.command === extra)) {
      plan.push({
        id: "manual", label: "Comando manual", command: extra,
        kind: "test", required: false, reason: "comando informado por você"
      });
    }
    return plan;
  }, [filesForChecks, verifyCommand]);

  const github = useMemo(
    () => new GitHubConnector({ tokenProvider: () => loadAiSettings().githubToken || null }),
    []
  );

  function refreshProjects() {
    const next = listProjects();
    setProjects(next);
    if (!next.find(item => item.id === projectId)) setProjectId(next[0]?.id ?? "");
  }

  function setAutonomyPatch(patch: Partial<AutonomyConfig>) {
    setAutonomy(saveAutonomy(patch));
  }

  function recordAudit(kind: AuditKind, detail: string) {
    setAudit(appendAudit({ kind, detail, at: Date.now() }));
  }

  // ------------------------------------------------------------------ GitHub (missão)

  async function importRepoToVm() {
    const raw = repoUrl.trim();
    if (!raw || repoBusy) return;
    const m = raw.match(/github\.com\/([^/]+)\/([^/#?]+)/i) || raw.match(/^([^/\s]+)\/([^/\s]+)$/);
    if (!m) { setRepoMsg("Use owner/repo ou URL do GitHub."); return; }
    const owner = cleanRepoName(m[1]);
    const repo = cleanRepoName(m[2].replace(/\.git$/i, ""));
    setRepoBusy(true);
    setRepoMsg("Importando repositório...");
    try {
      const { files, branch } = await importRepoToVmFromGitHub(owner, repo, loadAiSettings().githubToken, {
        ref: branchInput.trim() || undefined
      });
      setImported({ owner, repo, branch, files });
      setWorkspaceFiles(files);
      setPushReview(null);
      setVerification(null);
      setRepoMsg(`Importado: ${Object.keys(files).length} arquivo(s) de ${owner}/${repo} (${branch}) no /workspace.`);
      recordAudit("github-import", `${owner}/${repo} (${Object.keys(files).length} arquivos)`);
    } catch (error) {
      setImported(null);
      setRepoMsg(error instanceof Error ? error.message : "Falha ao importar repositório.");
      recordAudit("error", `importar ${owner}/${repo}: ${error instanceof Error ? error.message : "erro"}`);
    } finally {
      setRepoBusy(false);
    }
  }

  async function pushToGitHub(options: { skipReview?: boolean } = {}) {
    if (!imported) { setPushMsg("Importe um repositório primeiro."); return; }
    if (githubBusy) return;
    const token = loadAiSettings().githubToken;
    if (!token) { setPushMsg("Configure o token do GitHub em Configurações → IA."); return; }
    setGithubBusy(true);
    setPushMsg("Lendo o workspace e preparando commit...");
    try {
      const current = await linuxVm.pullFromVm();
      const before = imported.files;
      const changes: Array<{ path: string; before: string | null; after: string | null }> = [];
      for (const [path, content] of Object.entries(current)) {
        if ((before[path] ?? null) !== content) changes.push({ path, before: before[path] ?? null, after: content });
      }
      for (const path of Object.keys(before)) {
        if (!(path in current)) changes.push({ path, before: before[path], after: null });
      }
      if (changes.length === 0) { setPushMsg("Nenhuma alteração para enviar."); return; }

      if (!options.skipReview) {
        setPushMsg("Revisando as alterações antes de enviar...");
        let budget = 12000;
        const diffText = changes.map(change => {
          const diff = unifiedDiff(change.before ?? "", change.after ?? "", {
            fromFile: `a/${change.path}`,
            toFile: change.after === null ? "/dev/null" : `b/${change.path}`
          });
          const piece = diff.slice(0, Math.max(0, budget));
          budget -= piece.length;
          return piece;
        }).join("\n");
        try {
          const response = await generateWithAi(
            [
              "Revise este diff antes de abrir um Pull Request.",
              `Objetivo da missão: ${goal || "(não informado)"}`,
              "",
              diffText,
              "",
              "Responda na primeira linha exatamente OK se estiver tudo certo.",
              "Caso contrário, liste só problemas reais (bugs, código incompleto, risco) de forma curta."
            ].join("\n"),
            {
              maxTokens: 900,
              temperature: 0.1,
              systemPrompt: "Você é a NEXORA revisando código antes de um Pull Request. Seja objetiva e não invente problemas."
            }
          );
          const text = response.text.trim();
          const ok = /^OK\.?$/i.test(text.split("\n")[0]?.trim() ?? "");
          setPushReview({ text, ok });
          recordAudit("pull-request", `revisão final: ${ok ? "aprovada" : "com problemas"}`);
          if (!ok) {
            setPushMsg("A revisão final apontou problemas. Corrija ou use \"Enviar mesmo assim\".");
            return;
          }
        } catch (error) {
          setPushMsg(`Não foi possível revisar (${error instanceof Error ? error.message : "erro"}). Envie mesmo assim se quiser.`);
          setPushReview({ text: "Revisão indisponível.", ok: false });
          return;
        }
      }

      const branch = `nexora/missao-${Date.now().toString(36)}`;
      const created = await github.createBranch(imported.owner, imported.repo, imported.branch, branch);

      const summaryLines = mission?.steps.slice(0, 8).map(step => `- ${step.command}`).join("\n") ?? "";
      const prepared = await github.prepareCommit({
        owner: imported.owner,
        repo: imported.repo,
        branch: created.branch,
        message: `NEXORA: missão${goal.trim() ? ` "${goal.trim().slice(0, 60)}"` : ""}\n\n${summaryLines}`.trim(),
        changes
      });
      const pushed = await github.push(prepared, { authorized: true });
      recordAudit("github-push", `${imported.owner}/${imported.repo} · ${branch} · ${changes.length} arquivo(s)`);

      setPushMsg(`Commit enviado (${pushed.sha.slice(0, 7)}). Abrindo Pull Request...`);
      try {
        const pr = await github.createPullRequest({
          owner: imported.owner,
          repo: imported.repo,
          title: `NEXORA: ${goal.trim().slice(0, 80) || "alterações autônomas"}`,
          head: branch,
          base: imported.branch,
          body: [
            "Alterações feitas pela NEXORA no terminal embutido.",
            "",
            goal.trim() ? `Objetivo: ${goal.trim()}` : "",
            mission?.summary ? `Resumo: ${mission.summary}` : "",
            "",
            "```",
            summaryLines || "(sem passos registrados)",
            "```"
          ].filter(Boolean).join("\n")
        });
        setPushMsg(`Pull Request #${pr.number} aberto: ${pr.htmlUrl}`);
        recordAudit("pull-request", `#${pr.number} ${pr.title}`);
        setPrs(await github.listPullRequests(imported.owner, imported.repo).catch(() => []));
      } catch (error) {
        setPushMsg(`Commit enviado, mas o PR falhou: ${error instanceof Error ? error.message : "erro"}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Falha ao enviar.";
      setPushMsg(message);
      recordAudit("error", `push: ${message}`);
    } finally {
      setGithubBusy(false);
    }
  }

  async function loadPullRequests() {
    if (!imported || githubBusy) return;
    setGithubBusy(true);
    try {
      setPrs(await github.listPullRequests(imported.owner, imported.repo).catch(() => []));
    } catch (error) {
      setPushMsg(error instanceof Error ? error.message : "Falha ao listar PRs.");
    } finally {
      setGithubBusy(false);
    }
  }

  async function loadIssues() {
    if (!imported || githubBusy) return;
    setGithubBusy(true);
    try {
      setIssues(await github.listIssues(imported.owner, imported.repo).catch(() => []));
    } catch (error) {
      setPushMsg(error instanceof Error ? error.message : "Falha ao listar issues.");
    } finally {
      setGithubBusy(false);
    }
  }

  async function createIssueFromFailure() {
    if (!imported || !mission || issueBusy) return;
    setIssueBusy(true);
    setIssueMsg("");
    try {
      const body = [
        "Missão da NEXORA falhou.",
        "",
        `Objetivo: ${mission.goal}`,
        `Resumo: ${mission.summary}`,
        "",
        "Passos:",
        ...mission.steps.map(step =>
          `- \`${step.command}\` → ${(step.output || step.error || "").slice(0, 300)}`
        )
      ].join("\n");

      const issue = await github.createIssue(imported.owner, imported.repo, {
        title: `NEXORA: falha em "${mission.goal.slice(0, 60)}"`,
        body: body.slice(0, 60000)
      });
      setIssueMsg(`Issue #${issue.number} criada: ${issue.htmlUrl}`);
      recordAudit("pull-request", `issue #${issue.number} criada`);
    } catch (error) {
      setIssueMsg(error instanceof Error ? error.message : "Falha ao criar a issue.");
    } finally {
      setIssueBusy(false);
    }
  }

  async function mergePr(pr: { number: number; title: string; htmlUrl: string; state: string }) {
    if (!imported || githubBusy) return;
    setGithubBusy(true);
    try {
      const result = await github.mergePullRequest(imported.owner, imported.repo, pr.number);
      setPushMsg(result.merged
        ? `PR #${pr.number} mesclado (${result.sha.slice(0, 7)}).`
        : `Merge não concluído: ${result.message || "verifique o PR"}`);
      recordAudit("pull-request", `merge #${pr.number}`);
      setMergeConfirm(null);
      setPrs(await github.listPullRequests(imported.owner, imported.repo).catch(() => []));
    } catch (error) {
      setPushMsg(error instanceof Error ? error.message : "Falha ao mesclar o PR.");
    } finally {
      setGithubBusy(false);
    }
  }

  async function generatePrReview(pr: { number: number; title: string; htmlUrl: string }) {
    if (!imported || reviewBusy) return;
    setReviewBusy(true);
    setReviewPr(pr);
    setReviewText("");
    setReviewMsg("");
    try {
      const files = await github.listPullRequestFiles(imported.owner, imported.repo, pr.number, 30);
      if (files.length === 0) throw new Error("Nenhum arquivo alterado nesse PR.");
      const response = await generateWithAi(
        `Revise este Pull Request:\n\nTítulo: ${pr.title}\nURL: ${pr.htmlUrl}\n\nArquivos alterados:\n${files.map(f => `## ${f.path}\n\`\`\`\n${f.patch || "(sem diff disponível)"}\n\`\`\``).join("\n")}`,
        {
          maxTokens: 1200,
          temperature: 0.2,
          systemPrompt: "Você é a NEXORA revisando um Pull Request. Seja objetiva, aponte problemas reais e sugira melhorias concretas. Não invente problemas."
        }
      );
      setReviewText(response.text.trim());
    } catch (error) {
      setReviewMsg(error instanceof Error ? error.message : "Falha ao revisar o PR.");
    } finally {
      setReviewBusy(false);
    }
  }

  async function publishPrReview() {
    if (!imported || !reviewPr || !reviewText.trim() || reviewBusy) return;
    setReviewBusy(true);
    setReviewMsg("");
    try {
      await github.commentOnPullRequest(
        imported.owner,
        imported.repo,
        reviewPr.number,
        `## Revisão da NEXORA\n\n${reviewText}`
      );
      setReviewMsg(`Comentário publicado no PR #${reviewPr.number}.`);
      recordAudit("pull-request", `revisão publicada no #${reviewPr.number}`);
    } catch (error) {
      setReviewMsg(error instanceof Error ? error.message : "Falha ao publicar o comentário.");
    } finally {
      setReviewBusy(false);
    }
  }

  // ------------------------------------------------------------------ missão

  function downloadMissionReport() {
    if (!mission) return;
    try {
      const markdown = buildMissionReport({
        goal: mission.goal,
        plan: missionPlan,
        steps: mission.steps,
        summary: mission.summary,
        verification: verification
          ? { ok: verification.ok, text: verification.text }
          : null,
        repo: imported ? `${imported.owner}/${imported.repo}` : undefined
      });
      const blob = new Blob([markdown], { type: "text/markdown" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `nexora-missao-${new Date().toISOString().slice(0, 10)}.md`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { /* noop */ }
  }

  function computeDiffs(baseFiles: Record<string, string>, current: Record<string, string>) {
    const next: Array<{ path: string; diff: string }> = [];
    for (const [path, content] of Object.entries(current)) {
      const before = baseFiles[path] ?? "";
      if (before !== content) {
        next.push({ path, diff: unifiedDiff(before, content, { fromFile: `a/${path}`, toFile: `b/${path}` }) });
      }
    }
    for (const path of Object.keys(baseFiles)) {
      if (!(path in current)) {
        next.push({ path, diff: unifiedDiff(baseFiles[path], "", { fromFile: `a/${path}`, toFile: "/dev/null" }) });
      }
    }
    setDiffs(next.slice(0, 40));
  }

  async function pullWorkspace(): Promise<Record<string, string>> {
    const current = await linuxVm.pullFromVm();
    setWorkspaceFiles(current);
    setVerification(null);
    return current;
  }

  async function verifyWorkspaceFn(): Promise<{ ok: boolean; output: string }> {
    const result = await verifyWorkspace(devCoreUrl.trim(), workspaceFiles ?? undefined);
    setVerification(result);
    return { ok: result.ok, output: result.text };
  }

  async function runTeamNow() {
    const goalText = goal.trim();
    if (!goalText || teamRunning || missionRunning) return;
    setTeamRunning(true);
    setMission(null);
    setMissionError("");
    setEvents([]);
    setDiffs([]);
    setPushMsg("");

    const baseFiles = workspaceFiles ?? imported?.files ?? project?.files ?? state.baseFiles ?? {};
    const repo = imported ? repoKey(imported.owner, imported.repo) : "";

    try {
      await linuxVm.boot();
      await linuxVm.pushProjectToVm(baseFiles);

      const repoContext = Object.keys(baseFiles).length > 0
        ? buildRepoContext(baseFiles, goalText)
        : null;
      const memory = repo ? loadRepoMemory(repo) : [];
      const context = [
        repoContext?.text ?? "",
        memory.length > 0 ? `Memória de missões anteriores neste repositório:\n${formatRepoMemory(memory)}` : "",
        repo && loadRepoConventions(repo) ? `Convenções obrigatórias deste repositório:\n${loadRepoConventions(repo)}` : "",
      ].filter(Boolean).join("\n\n");

      const result = await runTeamMission({
        goal: goalText,
        context,
        ai: {
          generate: async (prompt: string, options?: { maxTokens?: number; temperature?: number; systemPrompt?: string; model?: string }) => {
            const response = await generateWithAi(prompt, {
              maxTokens: options?.maxTokens ?? 1200,
              temperature: options?.temperature ?? 0.2,
              systemPrompt: options?.systemPrompt,
              model: options?.model
            });
            return response.text;
          }
        },
        terminal: createVmMissionTerminal({
          importRepo: async (owner: string, repoName: string) => {
            const { files, branch } = await importRepoToVmFromGitHub(owner, repoName, loadAiSettings().githubToken);
            setImported(previous => previous ?? { owner, repo: repoName, branch, files });
            recordAudit("github-import", `${owner}/${repoName} (${Object.keys(files).length} arquivos, pela equipe)`);
            return `Repositório ${owner}/${repoName} importado para /workspace (branch ${branch}, ${Object.keys(files).length} arquivos).`;
          },
          initialImported: imported ? [`${imported.owner}/${imported.repo}`] : []
        }),
        files: createVmFilesWorkspace(baseFiles),
        verify: verifyWorkspaceFn,
        onEvent: event => setEvents(previous => [...previous, {
          type: event.type,
          text: event.taskId ? `[${event.taskId}] ${event.text}` : event.text
        }])
      });

      setMission({
        ok: result.ok,
        goal: goalText,
        steps: [],
        summary: result.summary
      });
      recordAudit(result.ok ? "mission" : "error", `equipe: ${goalText.slice(0, 100)} → ${result.summary.slice(0, 150)}`);
      if (repo) addRepoMemory(repo, { goal: goalText, summary: result.summary });

      const current = await pullWorkspace();
      computeDiffs(baseFiles, current);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setMissionError(message);
      recordAudit("error", `equipe: ${message}`);
    } finally {
      setTeamRunning(false);
    }
  }

  useEffect(() => {
    if (publishRequested === 0) return;
    if (!autoPublish || !imported || !githubToken || !mission?.ok) return;
    void pushToGitHub();
  }, [publishRequested]);

  function resolveCommand(approved: boolean) {
    const resolver = commandResolver.current;
    commandResolver.current = null;
    setPendingCommand(null);
    resolver?.(approved);
  }

  async function runMissionNow(objective = goal, resume?: MissionResume) {
    const goalText = objective.trim();
    if (!goalText || missionRunning) return;
    stopRef.current = false;
    setMissionRunning(true);
    setMission(null);
    setMissionError("");
    setEvents([]);
    setDiffs([]);
    setPushMsg("");
    setMissionPlan(resume?.plan ?? "");
    setPushReview(null);

    const baseFiles = imported?.files ?? project?.files ?? state.baseFiles ?? {};
    const repo = imported ? repoKey(imported.owner, imported.repo) : "";

    const repoContext = Object.keys(baseFiles).length > 0
      ? buildRepoContext(baseFiles, goalText)
      : null;
    const memory = repo ? loadRepoMemory(repo) : [];
    const context = [
      repoContext?.text ?? "",
      memory.length > 0 ? `Memória de missões anteriores neste repositório:\n${formatRepoMemory(memory)}` : "",
      repo && loadRepoConventions(repo) ? `Convenções obrigatórias deste repositório:\n${loadRepoConventions(repo)}` : "",
      formatLessons(lessonsForScope(loadLessons(), repo || "geral"))
    ].filter(Boolean).join("\n\n");

    let plan = resume?.plan ?? "";
    let currentObjective = goalText;
    let finalResult: MissionResult | null = null;
    let publishAfter = false;

    try {
      for (let round = 0; ; round++) {
        const result = await runMission({
          goal: currentObjective,
          autonomy,
          repo: imported ? { owner: imported.owner, repo: imported.repo } : null,
          files: resume || round > 0 ? undefined : (Object.keys(baseFiles).length > 0 ? baseFiles : undefined),
          context,
          resume: round === 0 ? resume : undefined,
          checkpoint: state => {
            const saved: MissionCheckpointState = {
              goal: currentObjective,
              repo,
              at: Date.now(),
              plan: state.plan,
              steps: state.steps,
              lastOutput: state.lastOutput
            };
            setCheckpoint(saved);
            try { localStorage.setItem(CHECKPOINT_KEY, JSON.stringify(saved)); } catch { /* noop */ }
          },
          approveCommand: autonomy.terminal
            ? undefined
            : command => new Promise<boolean>(resolve => {
                commandResolver.current = resolve;
                setPendingCommand(command);
              }),
          shouldStop: () => stopRef.current,
          lookupLesson: signature => findLessons(loadLessons(), signature, repo || undefined).map(lesson => lesson.method),
          onLesson: lesson => {
            const next = addLesson(loadLessons(), {
              scope: repo || "geral",
              errorSignature: lesson.errorSignature,
              method: lesson.method,
              source: `Code máximo · ${new Date().toLocaleDateString()}`
            });
            saveLessons(next);
            setLessons(next);
            recordAudit("mission", `lição: ${lesson.errorSignature} → ${lesson.method.slice(0, 80)}`);
            setPushMsg(`Aprendi: ${lesson.method.slice(0, 140)}`);
          },
          workspace: {
            read: path => linuxVm.readWorkspaceFile(path),
            write: async (path, content) => { await linuxVm.writeWorkspaceFile(path, content); },
            list: () => Object.keys(baseFiles)
          },
          ai: {
            generate: async (prompt: string, options?: { maxTokens?: number; temperature?: number; systemPrompt?: string }) => {
              const res = await generateWithAi(prompt, {
                maxTokens: options?.maxTokens ?? 300,
                temperature: options?.temperature ?? 0.2,
                systemPrompt: options?.systemPrompt
              });
              return res.text;
            }
          },
          terminal: createVmMissionTerminal({
            importRepo: async (owner: string, repoName: string) => {
              const { files, branch } = await importRepoToVmFromGitHub(owner, repoName, loadAiSettings().githubToken, {
                ref: branchInput.trim() || undefined
              });
              setImported(previous => previous ?? { owner, repo: repoName, branch, files });
              recordAudit("github-import", `${owner}/${repoName} (${Object.keys(files).length} arquivos, pela IA)`);
              return `Repositório ${owner}/${repoName} importado para /workspace (branch ${branch}, ${Object.keys(files).length} arquivos). git clone não é necessário.`;
            },
            initialImported: imported ? [`${imported.owner}/${imported.repo}`] : []
          }),
          onEvent: event => {
            setEvents(prev => [...prev, event]);
            if (event.type === "plan") { plan = event.text; setMissionPlan(event.text); }
          }
        });

        finalResult = result;
        setMission(result);

        const canAutoFix = autonomy.terminal && devCoreUrl.trim().length > 0 && round < 1;
        if (!canAutoFix || stopRef.current) break;

        const verificationResult = await verifyWorkspaceFn();
        if (!verificationResult || verificationResult.ok) break;

        currentObjective = [
          "A verificação do projeto falhou. Corrija os arquivos em /workspace.",
          "",
          "Evidências (saída real):",
          verificationResult.output.slice(-5000)
        ].join("\n");
        setGoal(currentObjective);
        setEvents(previous => [...previous, {
          type: "task",
          text: "Auto-correção: nova missão usando as falhas da verificação."
        }]);
      }

      if (publishAfter) setPublishRequested(value => value + 1);

      setCheckpoint(null);
      try { localStorage.removeItem(CHECKPOINT_KEY); } catch { /* noop */ }

      if (finalResult) {
        recordAudit("mission", `${goalText.slice(0, 120)} → ${finalResult.summary.slice(0, 150)}`);
        if (repo) addRepoMemory(repo, { goal: goalText, summary: finalResult.summary });

        const stored: LastMission = {
          at: Date.now(),
          goal: goalText,
          plan,
          summary: finalResult.summary,
          repo,
          steps: finalResult.steps.map(step => ({ command: step.command, output: step.output.slice(0, 2000), error: step.error }))
        };
        try { localStorage.setItem(LAST_MISSION_KEY, JSON.stringify(stored)); } catch { /* noop */ }
        setLastMission(stored);
      }

      if (Object.keys(baseFiles).length > 0) {
        try {
          const current = await pullWorkspace();
          computeDiffs(baseFiles, current);
        } catch {
          // diff é opcional
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setMissionError(message);
      recordAudit("error", `missão: ${message}`);
    } finally {
      setMissionRunning(false);
    }
  }

  function resumeLastMission() {
    if (missionRunning) return;
    if (checkpoint) {
      setGoal(checkpoint.goal);
      void runMissionNow(checkpoint.goal, {
        steps: checkpoint.steps,
        lastOutput: checkpoint.lastOutput,
        plan: checkpoint.plan
      });
      return;
    }
    if (!lastMission) return;
    const steps = lastMission.steps.slice(-5)
      .map(step => `$ ${step.command}\n${(step.output || step.error || "").slice(0, 400)}`)
      .join("\n\n");
    const objective = [
      lastMission.goal,
      "",
      "Continue de onde a missão anterior parou (não recomece do zero).",
      lastMission.plan ? `Plano anterior:\n${lastMission.plan}` : "",
      steps ? `Últimos passos:\n${steps}` : ""
    ].filter(Boolean).join("\n");
    setGoal(objective);
    void runMissionNow(objective);
  }

  // ----------------------------------------------------------------- verificação

  async function runVerificationNow(): Promise<WorkspaceVerification | null> {
    if (verifyBusy) return null;
    setVerifyBusy(true);
    setVerifyError("");
    try {
      const result = await verifyWorkspace(devCoreUrl.trim(), workspaceFiles ?? undefined);
      setVerification(result);
      recordAudit(
        result.ok ? "mission" : "error",
        `verificação: ${result.checks} checagem(ns)`
      );
      return result;
    } catch (error) {
      setVerifyError(error instanceof Error ? error.message : String(error));
      return null;
    } finally {
      setVerifyBusy(false);
    }
  }

  async function verifyNow() {
    await runVerificationNow();
  }

  function fixFromVerification() {
    const evidence = verification?.text
      ?? staticFindings.map((f: { path: string; line: number; message: string }) => `${f.path}:${f.line} ${f.message}`).join("\n");
    const objective = [
      "A verificação do projeto falhou. Corrija os arquivos em /workspace.",
      "",
      "Evidências (saída real):",
      evidence.slice(-6000)
    ].join("\n");
    setGoal(objective);
    void runMissionNow(objective);
  }

  // ============================================================
  // AGENTE DEV BRAIN (lado direito, fluxo de pensamento)
  // ============================================================

  const [agentTab, setAgentTab] = useState<"projects" | "files" | "github" | "agent" | "tests" | "diagnostic" | "preview" | "linux">("agent");
  const [agentGoal, setAgentGoal] = useState("");
  const [authorizeTests, setAuthorizeTests] = useState(false);
  const [agentMode, setAgentMode] = useState<"apply" | "propose" | "dry-run">("apply");
  const [agentState, setAgentState] = useState<AgentState>("idle");
  const [agentReport, setAgentReport] = useState<DevReport | null>(null);
  const [agentRunning, setAgentRunning] = useState(false);
  const brainRef = useRef<DevBrain | null>(null);

  const [ghToken, setGhToken] = useState("");
  const [ghOwner, setGhOwner] = useState("");
  const [ghRepo, setGhRepo] = useState("");
  const [ghBranch, setGhBranch] = useState("main");
  const [ghRepos, setGhRepos] = useState<GitHubRepository[]>([]);
  const [ghMessage, setGhMessage] = useState("");
  const [ghBusy, setGhBusy] = useState(false);
  const [ghError, setGhError] = useState("");
  const [prepared, setPrepared] = useState<PreparedCommit | null>(null);
  const [preparedSource, setPreparedSource] = useState<"local" | "github-file">("local");
  const [ghAuthorized, setGhAuthorized] = useState(false);
  const [pushResult, setPushResult] = useState("");
  const [remoteTree, setRemoteTree] = useState<RemoteTreeEntry[]>([]);
  const [remoteQuery, setRemoteQuery] = useState("");
  const [remoteFile, setRemoteFile] = useState<RemoteFileEdit | null>(null);
  const [prResult, setPrResult] = useState<{ htmlUrl: string; number: number } | null>(null);

  const [changes, setChanges] = useState<FileChange[]>([]);
  const [previewChange, setPreviewChange] = useState<FileChange | null>(null);

  const [analysis, setAnalysis] = useState<RepoAnalysis | null>(null);
  const [memorySize, setMemorySize] = useState(0);
  const [diagBusy, setDiagBusy] = useState(false);

  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState<Array<{ role: "user" | "assistant"; content: string }>>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState("");
  const chatAbortRef = useRef<AbortController | null>(null);

  const agentProject = useMemo(() => projects.find(p => p.id === projectId) ?? null, [projects, projectId]);

  const agentWorkspace = useMemo(() => {
    if (!agentProject) return null;
    return new MemoryWorkspace(agentProject.name, { ...agentProject.files }, () => { /* persisted on save */ });
  }, [agentProject, projectId]);

  const persistAgentWorkspace = useCallback(() => {
    if (!agentWorkspace || !agentProject) return;
    updateProject(agentProject.id, { files: agentWorkspace.toJSON() });
    saveProjects(listProjects());
    setProjects(listProjects());
  }, [agentWorkspace, agentProject]);

  useEffect(() => { saveProjects(listProjects()); setProjects(listProjects()); }, []);

  const agentConnector = useMemo(() => new GitHubConnector({ tokenProvider: () => ghToken || null }), [ghToken]);
  const agentRemoteFiles = useMemo(() => filterRemoteFiles(remoteTree, remoteQuery), [remoteTree, remoteQuery]);
  const agentMemory = useMemo(
    () => new ProjectMemory(agentProject?.name ?? "nexora-code"),
    [agentProject?.name]
  );

  const agentCommandRunner: CommandRunner = useMemo(() => {
    return new LinuxVmCommandRunner();
  }, []);

  async function agentRefreshProjects() { saveProjects(listProjects()); setProjects(listProjects()); }

  function agentOpenProject(id: string) {
    setProjectId(id);
    setSelectedFile("");
    setChanges([]);
    setAgentReport(null);
    setAgentTab("files");
  }

  const agentFileList = useMemo(() => {
    if (!agentWorkspace) return [];
    const paths = agentWorkspace.paths();
    return paths;
  }, [agentWorkspace]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!agentWorkspace || !selectedFile) { setEditorValue(""); return; }
      try {
        const content = await agentWorkspace.read(selectedFile);
        if (!cancelled) { setEditorValue(content); setEditorNote(""); }
      } catch { if (!cancelled) { setEditorValue(""); setEditorNote(""); } }
    }
    load();
    return () => { cancelled = true; };
  }, [agentWorkspace, selectedFile]);

  async function agentSaveFile() {
    if (!agentWorkspace || !selectedFile) return;
    const before = await agentWorkspace.read(selectedFile).catch(() => null);
    await agentWorkspace.write(selectedFile, editorValue);
    setEditorNote("");
    persistAgentWorkspace();

    if (before !== editorValue) {
      const path = selectedFile;
      setChanges(prev => [{
        id: `manual-${Date.now().toString(36)}`,
        kind: before === null ? "create" : "update",
        path, before, after: editorValue,
        diff: unifiedDiff(before ?? "", editorValue, { fromFile: `a/${path}`, toFile: `b/${path}` }),
        at: Date.now(), author: "user", message: "Edição manual no Code"
      }, ...prev]);
    }
  }

  async function agentCreateFile() {
    if (!agentWorkspace) return;
    const name = await dialog.prompt("Caminho do novo arquivo (ex.: src/novo.ts)");
    if (!name) return;
    try {
      await agentWorkspace.write(name, "");
      persistAgentWorkspace();
      setSelectedFile(name);
    } catch (error) { dialog.alert(error instanceof Error ? error.message : "Falha ao criar arquivo.", "error"); }
  }

  async function agentDeleteFile(path: string) {
    if (!agentWorkspace) return;
    if (!(await dialog.confirm(`Remover ${path}?`, { danger: true }))) return;
    await agentWorkspace.remove(path);
    persistAgentWorkspace();
    if (selectedFile === path) setSelectedFile(null);
  }

  async function agentRenameFile(path: string) {
    if (!agentWorkspace) return;
    const to = await dialog.prompt("Novo caminho", path);
    if (!to || to === path) return;
    try {
      await agentWorkspace.rename(path, to);
      persistAgentWorkspace();
      if (selectedFile === path) setSelectedFile(to);
    } catch (error) { dialog.alert(error instanceof Error ? error.message : "Falha ao renomear.", "error"); }
  }

  async function agentMakeBrain(): Promise<DevBrain | null> {
    if (!agentWorkspace) return null;
    const core = getAiCore();
    const providerReady = await core.listEngines()
      .then(list => list.find(item => item.id === core.getDefaultProviderId())?.available ?? false)
      .catch(() => false);
    const assistant = providerReady ? new FunctionCodeAssistant(async (promptText: string, systemPrompt?: string) => {
      const result = await core.generate(promptText, {
        history: [{ role: "system", content: systemPrompt ?? "Retorne apenas o pedido. Não invente." }],
        maxTokens: CHAT_DEFAULT_MAX_TOKENS
      }, "auto");
      return result.text;
    }) : undefined;

    const brain = new DevBrain(agentWorkspace, agentCommandRunner, { memory: agentMemory, assistant });
    brain.control.onChange(setAgentState);
    return brain;
  }

  async function agentRunAgent() {
    if (!agentWorkspace || agentRunning) return;
    if (!agentGoal.trim()) { dialog.alert("Descreva o objetivo do agente.", "warn"); return; }

    const brain = await agentMakeBrain();
    if (!brain) return;
    brainRef.current = brain;
    setAgentRunning(true);
    setAgentReport(null);
    try {
      const result = await brain.run(agentGoal.trim(), {
        authorizeTests,
        mode: agentMode,
        cwd: agentWorkspace.root,
        memory: agentMemory
      });
      setAgentReport(result);
      setChanges(prev => [...result.changes, ...prev]);
      persistAgentWorkspace();
    } finally {
      setAgentRunning(false);
    }
  }

  async function agentRunTests() {
    if (!agentWorkspace) return;
    setDiagBusy(true);
    try {
      const analysisNow = await new RepoAnalyzer(agentWorkspace).analyze();
      const runner = new TestRunner(agentCommandRunner);
      const plans = runner.planTests(analysisNow, agentWorkspace.root);
      const summary = await runner.runAll(plans, { authorized: authorizeTests });
      const testSummary: TestRunSummary = summary as unknown as TestRunSummary;
      setSideTab("tests");
    } finally { setDiagBusy(false); }
  }

  async function agentRunDiagnostics() {
    if (!agentWorkspace) return;
    setDiagBusy(true);
    try {
      const analysisNow = await new RepoAnalyzer(agentWorkspace).analyze();
      setAnalysis(analysisNow);
      setMemorySize(await agentMemory.size());
    } finally { setDiagBusy(false); }
  }

  async function agentGh(fn: () => Promise<void>) {
    setGhBusy(true); setGhError("");
    try { await fn(); } catch (error) {
      setGhError(error instanceof Error ? error.message : "Falha no GitHub.");
    } finally { setGhBusy(false); }
  }

  async function agentGhListRepos() {
    await agentGh(async () => { setGhRepos(await agentConnector.listRepositories()); });
  }

  async function agentGhPrepareCommit() {
    if (!agentWorkspace || !agentProject) return;
    await agentGh(async () => {
      const analysisNow = await new RepoAnalyzer(agentWorkspace).analyze();
      void analysisNow;
      const local = agentWorkspace.toJSON();
      const changes = Object.entries(local).map(([path, content]) => ({ path, after: content }));
      const commit = await agentConnector.prepareCommit({
        owner: ghOwner, repo: ghRepo, branch: ghBranch,
        message: ghMessage, changes
      });
      setPrepared(commit);
      setPreparedSource("local");
      setGhAuthorized(false);
      setPushResult("");
    });
  }

  async function agentGhPush() {
    if (!prepared) return;
    if (!ghAuthorized) { setGhError("Marque a autorização explícita antes de enviar."); return; }
    await agentGh(async () => {
      const result = await agentConnector.push(prepared, { authorized: true });
      setPushResult(`Commit enviado: ${result.sha}`);
      setPrepared(null);
      setPreparedSource("local");
      setGhAuthorized(false);
    });
  }

  async function agentGhCreatePullRequest() {
    if (!prepared) return;
    if (!ghAuthorized) { setGhError("Marque a autorização explícita antes de abrir o Pull Request."); return; }
    await agentGh(async () => {
      const summary = agentReport?.goal ?? prepared.message;
      const changesDesc = prepared.files.map(f => `- ${f.path}`).join("\n");
      const payload = buildPullRequestPayload(
        ghOwner, ghRepo, prepared.branch, summary,
        `Alterações propostas pela NEXORA AI:\n\n${changesDesc}\n\nRevise o diff antes de fazer o merge.`,
        ghBranch
      );
      const pr = await agentConnector.createPullRequest({
        owner: payload.owner,
        repo: payload.repo,
        title: payload.title,
        head: payload.branch,
        base: payload.baseBranch,
        body: payload.body,
        draft: false
      });
      setPrResult({ htmlUrl: pr.htmlUrl ?? "", number: pr.number });
      setPrepared(null);
      setPreparedSource("local");
      setGhAuthorized(false);
    });
  }

  async function agentGhLoadTree() {
    if (!ghOwner || !ghRepo) return;
    await agentGh(async () => {
      const tree = await agentConnector.listTree(ghOwner, ghRepo, ghBranch);
      setRemoteTree(tree);
      const total = tree.filter(item => item.type === "blob").length;
      setPushResult(`${total} arquivo(s) na branch ${ghBranch}.`);
    });
  }

  async function agentGhOpenRemoteFile(path: string) {
    if (hasRemoteChanges(remoteFile)) {
      const discard = await dialog.confirm(
        `Descartar as alterações não enviadas de ${remoteFile?.path}?`,
        { danger: true }
      );
      if (!discard) return;
    }
    await agentGh(async () => {
      const content = await agentConnector.readFile(ghOwner, ghRepo, path, ghBranch);
      setRemoteFile({ path, original: content, content });
      setPrepared(null);
      setPreparedSource("local");
      setGhAuthorized(false);
      setPushResult("");
    });
  }

  async function agentGhSaveRemoteFile() {
    if (!remoteFile || !hasRemoteChanges(remoteFile)) return;
    await agentGh(async () => {
      const commit = await agentConnector.prepareCommit({
        owner: ghOwner, repo: ghRepo, branch: ghBranch,
        message: defaultCommitMessage(remoteFile.path, ghMessage),
        changes: buildFileCommitChanges(remoteFile)
      });
      setPrepared(commit);
      setPreparedSource("github-file");
      setGhAuthorized(false);
      setPushResult("");
    });
  }

  async function agentGhCreateBranch() {
    await agentGh(async () => {
      const name = `nexora-${Date.now().toString(36)}`;
      const result = await agentConnector.createBranch(ghOwner, ghRepo, ghBranch, name);
      setGhBranch(result.branch);
      setPushResult(`Branch criada: ${result.branch}`);
    });
  }

  async function agentGhImportRepo() {
    if (!agentWorkspace) return;
    await agentGh(async () => {
      const result = await agentConnector.importInto(agentWorkspace, ghOwner, ghRepo, ghBranch);
      persistAgentWorkspace();
      setPushResult(`Importados ${result.imported} arquivo(s); ${result.skipped} ignorado(s).`);
    });
  }

  async function agentSendChat() {
    const text = chatInput.trim();
    if (!text || chatBusy) return;
    chatAbortRef.current?.abort();
    const controller = new AbortController();
    chatAbortRef.current = controller;

    setChatBusy(true); setChatError("");
    setChatMessages(prev => [...prev, { role: "user", content: text }]);
    setChatInput("");
    try {
      const files = agentWorkspace ? agentWorkspace.paths().slice(0, 25).join("\n") : "";
      const context = files ? `\n\nArquivos do projeto (parcial):\n${files}` : "";
      const result = await generateWithAi(text + context, {
        history: [
          { role: "system", content: "Você é o NEXORA DEV INTELLIGENCE, um engenheiro de software. Responda em português. Seja preciso, não invente APIs nem resultados de testes. Quando sugerir código, entregue código completo e aplicável." },
          ...trimHistory(chatMessages.slice(-8).map(m => ({ role: m.role, content: m.content })))
        ],
        signal: controller.signal,
        maxTokens: CHAT_DEFAULT_MAX_TOKENS
      });
      if (controller.signal.aborted) return;
      setChatMessages(prev => [...prev, { role: "assistant", content: result.text }]);
    } catch (error) {
      if (controller.signal.aborted) return;
      setChatError(error instanceof Error ? error.message : "Provedor de IA indisponível.");
    } finally {
      if (chatAbortRef.current === controller) { chatAbortRef.current = null; setChatBusy(false); }
    }
  }

  // ============================================================
  // RENDER
  // ============================================================

  const steps = state.events.filter(event => event.type === "action").length;
  const elapsed = running && state.startedAt > 0
    ? Math.max(0, Math.floor((now - state.startedAt) / 1000))
    : 0;
  const feed = useMemo(() => buildCodeFeed(state.events, state.goal), [state.events, state.goal]);
  const auditRecent = useMemo(() => loadAudit().slice(0, 5), [state.updatedAt]);

  const allEvents = useMemo(() => {
    const missionEvents = events.map(e => ({
      id: `m-${e.step ?? Math.random()}`,
      type: e.type as "command" | "action" | "plan" | "task" | "error",
      text: e.text,
      step: e.step
    }));
    const feedEvents = feed.map(f => ({
      id: `f-${f.kind}-${Math.random()}`,
      type: f.kind === "tool" ? "action" : f.kind === "verify" ? "action" : f.kind === "error" ? "error" : "action",
      text: f.kind === "tool" ? f.label : f.text,
      step: undefined
    }));
    return [...missionEvents, ...feedEvents].slice(-50);
  }, [events, feed]);

  return (
    <div className="code-screen">
      <div className="terminal-hero">
        <div>
          <h2>Code <span>· máximo</span></h2>
          <p>
            Modo Code unificado: editor, terminal Linux, agente autônomo, GitHub, testes e
            diagnóstico em uma só tela. Digite o objetivo abaixo e acompanhe o pensamento
            e os comandos da NEXORA em tempo real.
          </p>
        </div>
        <div className="terminal-badges">
          <span className={`badge ${running ? "live" : ""}`}><i /> {STATUS_LABEL[state.status]}</span>
          <span className="badge"><Zap size={12} /> até {CODE_MAX_PRESET.maxTasks} tarefas</span>
          <span className="badge"><Shield size={12} /> sandbox</span>
        </div>
      </div>

      <div className="code-session-bar">
        <div className="code-session-info">
          <b>{state.repo ? `${state.repo.owner}/${state.repo.repo}` : "Sem repositório"}</b>
          <small>
            {state.repo ? `branch ${state.repo.branch}` : "importe um repo ou use um projeto"}
            {" · "}modelo {getModelForProvider(settings)}
            {" · "}passos {steps}
          </small>
        </div>
        <div className="row">
          <button
            className={`small ${state.pairMode ? "primary" : ""}`}
            onClick={() => codeSession.setPairMode(!state.pairMode)}
            title="Pair: aprova cada alteração. Auto: aplica direto."
          >
            {state.pairMode ? "Pair (aprovar)" : "Auto"}
          </button>
          <button
            className={`small ${state.delegateOpenCode ? "primary" : ""}`}
            onClick={() => codeSession.setDelegateOpenCode(!state.delegateOpenCode)}
            title="Permite a equipe delegar tarefas ao agente OpenCode."
          >
            Delegar OpenCode
          </button>
          {running ? (
            <button className="small" onClick={() => codeSession.stop()}><Square size={12} /> Parar</button>
          ) : (
            <>
              {state.status === "paused" && (
                <button className="small" onClick={() => void codeSession.resume()}><RotateCcw size={12} /> Continuar</button>
              )}
              <button className="small" onClick={() => codeSession.reset()}><X size={12} /> Nova sessão</button>
            </>
          )}
        </div>
      </div>

      <div className="code-layout">
        {/* ========================================================
             PAINEL ESQUERDO: fluxo de pensamento + comandos (Claude Code style)
             ======================================================== */}
        <div className="code-main panel">
          <div className="panel-head">
            <b>Fluxo da NEXORA</b>
            <span className="muted small">pensamento · comandos · saídas em tempo real</span>
          </div>

          <div className="code-conversation">
            {allEvents.length === 0 && (
              <p className="muted small">
                Digite um objetivo abaixo. A NEXORA planeja, escreve, testa e revisa —
                cada passo aparece aqui com o comando executado e a saída real.
              </p>
            )}
            {allEvents.map((item, index) => (
              <div key={index} className="code-event">
                <div className="event-kind">
                  {item.type === "command" ? (
                    <TerminalSquare size={11} />
                  ) : item.type === "plan" ? (
                    <Cpu size={11} />
                  ) : item.type === "task" ? (
                    <Bot size={11} />
                  ) : item.type === "error" ? (
                    <X size={11} />
                  ) : (
                    <Check size={11} />
                  )}
                </div>
                <div className="event-body">
                  <div className="event-line">
                    {item.type === "command" ? `$ ${item.text}` : item.text}
                  </div>
                </div>
              </div>
            ))}
            {running && (
              <div className="code-working">
                <span className="typing-indicator"><span /><span /><span /></span>
                Trabalhando há {elapsed}s
              </div>
            )}
          </div>

          {state.pending && (
            <div className="approval-card">
              <div className="panel-head">
                <b>Aprovar alteração</b>
                <code>{state.pending.path}</code>
              </div>
              <pre className="diff-view">{state.pending.diff || "(sem diferença)"}</pre>
              <div className="row">
                <button className="primary small" onClick={() => codeSession.resolveApproval(true)}><Check size={12} /> Aprovar</button>
                <button className="danger small" onClick={() => codeSession.resolveApproval(false)}><X size={12} /> Rejeitar</button>
              </div>
            </div>
          )}

          {state.error && <div className="chat-error" role="alert"><b>Erro</b><span>{state.error}</span></div>}
          {state.summary && <p className="ok-note">{state.summary}</p>}
        </div>

        {/* ========================================================
             PAINEL DIREITO: editor, terminal, abas do agente
             ======================================================== */}
        <div className="code-side panel">
          <div className="code-side-tabs">
            <button className={`code-tab ${sideTab === "agent" ? "active" : ""}`} onClick={() => setSideTab("agent")}>Agente</button>
            <button className={`code-tab files-tab ${sideTab === "files" ? "active" : ""}`} onClick={() => setSideTab("files")}>Arquivos</button>
            <button className={`code-tab ${sideTab === "tests" ? "active" : ""}`} onClick={() => setSideTab("tests")}>Testes</button>
            <button className={`code-tab ${sideTab === "delivery" ? "active" : ""}`} onClick={() => setSideTab("delivery")}>Entrega</button>
            <button className={`code-tab ${sideTab === "linux" ? "active" : ""}`} onClick={() => setSideTab("linux")}>Linux VM</button>
            <button className={`code-tab ${sideTab === "diagnostic" ? "active" : ""}`} onClick={() => setSideTab("diagnostic")}>Diagnóstico</button>
            <button className={`code-tab ${sideTab === "github" ? "active" : ""}`} onClick={() => setSideTab("github")}>GitHub</button>
            <button className={`code-tab ${sideTab === "settings" ? "active" : ""}`} onClick={() => setSideTab("settings")}>Configurações</button>
          </div>

          {sideTab === "agent" && (
            <div className="code-agent">
              <div className="row quick-actions">
                {QUICK_ACTIONS.map(action => (
                  <button key={action} className="chip" onClick={() => setGoal(action)}>{action}</button>
                ))}
              </div>

              <div className="code-conversation">
                {feed.length === 0 && (
                  <p className="muted small">
                    Descreva o objetivo abaixo. A equipe planeja, escreve, testa e revisa -
                    os passos aparecem aqui em tempo real.
                  </p>
                )}
                {feed.map((item, index) => <FeedRow key={index} item={item} />)}
                {running && (
                  <div className="code-working">
                    <span className="typing-indicator"><span /><span /><span /></span>
                    Trabalhando há {elapsed}s
                  </div>
                )}
              </div>

              {state.pending && (
                <div className="approval-card">
                  <div className="panel-head">
                    <b>Aprovar alteração</b>
                    <code>{state.pending.path}</code>
                  </div>
                  <pre className="diff-view">{state.pending.diff || "(sem diferença)"}</pre>
                  <div className="row">
                    <button className="primary small" onClick={() => codeSession.resolveApproval(true)}><Check size={12} /> Aprovar</button>
                    <button className="danger small" onClick={() => codeSession.resolveApproval(false)}><X size={12} /> Rejeitar</button>
                  </div>
                </div>
              )}

              {state.error && <div className="chat-error" role="alert"><b>Erro</b><span>{state.error}</span></div>}
              {state.summary && <p className="ok-note">{state.summary}</p>}
            </div>
          )}

          {sideTab === "files" && (
            <div className="code-workspace">
              <div className="panel-head">
                <b>Workspace</b>
                <div className="row">
                  <button className="small" onClick={() => void refreshFiles()} disabled={busy === "files"}>
                    <RefreshCw size={12} /> {busy === "files" ? "..." : "Atualizar"}
                  </button>
                  <button className="small" onClick={() => void agentSaveFile()} disabled={!selectedFile || busy === "save"}>
                    <Save size={12} /> Salvar
                  </button>
                </div>
              </div>

              <div className="code-files">
                {Object.keys(files).length === 0 && (
                  <p className="muted small">Nenhum arquivo. Importe um repositório ou envie um projeto.</p>
                )}
                {Object.keys(files).slice(0, 200).map(path => (
                  <button
                    key={path}
                    className={`code-file ${selectedFile === path ? "active" : ""}`}
                    onClick={() => setSelectedFile(path)}
                  >
                    <FileText size={11} /> {path}
                  </button>
                ))}
              </div>

              {selectedFile && (
                <>
                  <div className="panel-head">
                    <b>{selectedFile}</b>
                    <span className="muted small">{editorValue.length} chars</span>
                  </div>
                  <textarea
                    className="code-editor-area"
                    value={editorValue}
                    onChange={event => { setEditorValue(event.target.value); setEditorNote(""); }}
                    spellCheck={false}
                    aria-label={`Editar ${selectedFile}`}
                  />
                  {editorNote && <p className="muted small">{editorNote}</p>}
                </>
              )}
            </div>
          )}

          {sideTab === "tests" && (
            <div className="code-tests">
              <div className="panel-head">
                <b>Testador NEXORA</b>
                <button className="small" onClick={() => void verify()} disabled={busy === "verify"}>
                  <Play size={12} /> {busy === "verify" ? "Testando..." : "Verificar tudo"}
                </button>
              </div>
              {state.verification ? (
                <>
                  <p className={state.verification.ok ? "ok-note" : "warn-note"}>
                    {state.verification.ok ? "Verificação passou" : "Verificação falhou"}
                  </p>
                  <pre className="lab-console">{state.verification.text}</pre>
                </>
              ) : (
                <p className="muted small">
                  As checagens detectadas no projeto (testes, typecheck, lint, build) rodam aqui com a saída real.
                </p>
              )}
            </div>
          )}

          {sideTab === "delivery" && (
            <div className="code-delivery">
              <div className="panel-head">
                <b>Entrega</b>
                <button className="primary small" onClick={() => void publish()} disabled={!state.repo || busy === "publish"}>
                  <UploadCloud size={12} /> {busy === "publish" ? "Enviando..." : "Abrir PR"}
                </button>
              </div>
              {state.publishMsg && <p className="muted small">{state.publishMsg}</p>}

              <div className="stat-grid">
                <div className="stat"><span>Tarefas</span><b>{state.outcomes.length}</b></div>
                <div className="stat"><span>Concluídas</span><b>{state.outcomes.filter(item => item.status === "done").length}</b></div>
                <div className="stat"><span>Arquivos alterados</span><b>{state.diffs.length}</b></div>
                <div className="stat"><span>Status</span><b>{STATUS_LABEL[state.status]}</b></div>
              </div>

              {state.diffs.length > 0 ? (
                <details className="diff-details" open={state.diffs.length <= 3}>
                  <summary>{state.diffs.length} arquivo(s) alterado(s) · ver diff</summary>
                  {state.diffs.map(item => (
                    <div key={item.path} className="change-row">
                      <div className="change-head"><code>{item.path}</code></div>
                      <pre className="diff-view">{item.diff}</pre>
                    </div>
                  ))}
                </details>
              ) : (
                <p className="muted small">Nenhum diff ainda. Rode uma missão para alterar arquivos.</p>
              )}

              {state.outcomes.length > 0 && (
                <div className="activity-feed">
                  {state.outcomes.map((outcome, index) => (
                    <div key={index} className="activity-item">
                      <span className={`dot ${outcome.status === "done" ? "" : "warn"}`} />
                      <div>
                        <b>{outcome.task.id} · {outcome.task.role} · {outcome.status}</b>
                        <span>{outcome.summary}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {auditRecent.length > 0 && (
                <>
                  <div className="panel-head"><b>Auditoria recente</b></div>
                  <div className="activity-feed">
                    {auditRecent.map((entry, index) => (
                      <div key={index} className="activity-item">
                        <span className={`dot ${entry.kind === "error" ? "warn" : ""}`} />
                        <div>
                          <b>{entry.kind} · {formatAuditTime(entry.at)}</b>
                          <span>{entry.detail}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {sideTab === "linux" && (
            <div className="panel">
              <LinuxTerminal project={project} />
            </div>
          )}

          {sideTab === "diagnostic" && (
            <div className="panel">
              <div className="panel-head"><b>Relatórios de diagnóstico</b><button className="primary small" disabled={diagBusy || !agentProject} onClick={agentRunDiagnostics}>Gerar</button></div>
              {analysis ? (
                <div className="diag">
                  <div className="stat-grid">
                    <Stat label="Arquivos" value={String(analysis.totalFiles)} />
                    <Stat label="Diretórios" value={String(analysis.totalDirectories)} />
                    <Stat label="Bytes" value={String(analysis.totalBytes)} />
                    <Stat label="Linguagens" value={String(analysis.languages.length)} />
                    <Stat label="Gerenciador" value={analysis.packageManager ?? "—"} />
                    <Stat label="TODO/FIXME" value={String(analysis.todoCount)} />
                    <Stat label="Possíveis segredos" value={String(analysis.secretFindings.length)} />
                    <Stat label="Memória" value={String(memorySize)} />
                  </div>
                  <h4>Linguagens</h4>
                  <ul>{analysis.languages.map(l => <li key={l.language}>{l.language}: {l.files} arquivo(s)</li>)}</ul>
                  <h4>Scripts</h4>
                  <pre className="diff-view">{JSON.stringify(analysis.scripts, null, 2)}</pre>
                  <h4>Comandos de teste detectados</h4>
                  <ul>{analysis.testCommands.map(c => <li key={c}><code>{c}</code></li>)}{analysis.testCommands.length === 0 && <li className="muted">nenhum</li>}</ul>
                  {analysis.secretFindings.length > 0 && <>
                    <h4>Possíveis segredos (redigidos)</h4>
                    <ul>{analysis.secretFindings.map((s, i) => <li key={i}>{s.kind} · {s.path}:{s.line} · {s.excerpt}</li>)}</ul>
                  </>}
                </div>
              ) : <p className="muted small">Nenhum diagnóstico gerado. Nenhuma informação é inventada.</p>}
            </div>
          )}

          {sideTab === "github" && (
            <div className="panel">
              <div className="panel-head"><b>Conexão com GitHub</b><span className="muted small">nada é enviado sem autorização explícita</span></div>

              <label className="field"><KeyRound size={12} /> Token GitHub (fine-grained, permissões mínimas)
                <input type="password" value={ghToken} autoComplete="off" placeholder="ghp_… / github_pat_…"
                  onChange={e => { setGhToken(e.target.value); setPrepared(null); setGhAuthorized(false); }} />
              </label>
              <div className="row">
                <button className="small" onClick={() => { setGhToken(""); setPrepared(null); setGhAuthorized(false); }}>Limpar token</button>
                <small className="muted">O token fica só na memória desta tela. Não é salvo, logado nem versionado. Permissões mínimas: Metadata read + Contents read (read) / Contents read&amp;write (push).</small>
              </div>

              <div className="row wrap">
                <input className="input inline" value={ghOwner} onChange={e => { setGhOwner(e.target.value); setRemoteTree([]); setRemoteFile(null); }} placeholder="owner" />
                <input className="input inline" value={ghRepo} onChange={e => { setGhRepo(e.target.value); setRemoteTree([]); setRemoteFile(null); }} placeholder="repo" />
                <input className="input inline" value={ghBranch} onChange={e => { setGhBranch(e.target.value); setRemoteTree([]); setRemoteFile(null); }} placeholder="branch" />
                <button disabled={ghBusy} onClick={agentGhListRepos}><FolderGit2 size={13} /> Listar repositórios</button>
                <button disabled={ghBusy || !ghOwner || !ghRepo} onClick={agentGhImportRepo}><Download size={13} /> Importar arquivos</button>
                <button disabled={ghBusy || !ghOwner || !ghRepo} onClick={agentGhCreateBranch}><GitBranch size={13} /> Criar branch</button>
              </div>

              {ghRepos.length > 0 && (
                <div className="repo-list">
                  {ghRepos.map(r => (
                    <button key={r.id} className="repo-row" onClick={() => { setGhOwner(r.owner); setGhRepo(r.name); setGhBranch(r.defaultBranch); setRemoteTree([]); setRemoteFile(null); setPrepared(null); setPreparedSource("local"); }}>
                      <b>{r.fullName}</b><small>{r.private ? "privado" : "público"} · {r.defaultBranch}{r.permissions?.push === false ? " · somente leitura" : ""}</small>
                    </button>
                  ))}
                </div>
              )}

              <div className="remote-edit-box">
                <div className="panel-head"><b>Editar arquivo do GitHub</b><span className="muted small">nada é salvo sem confirmar</span></div>
                <p className="muted small">Carregue os arquivos da branch, abra um arquivo, edite e salve com commit confirmado em <code>{ghOwner || "owner"}/{ghRepo || "repo"}@{ghBranch || "branch"}</code>.</p>
                <div className="row wrap">
                  <button disabled={ghBusy || !ghOwner || !ghRepo || !ghBranch} onClick={agentGhLoadTree}><RefreshCw size={13} /> Carregar arquivos da branch</button>
                  <div className="search-box"><Search size={13} /><input value={remoteQuery} onChange={e => setRemoteQuery(e.target.value)} placeholder="Filtrar arquivos do GitHub" /></div>
                </div>
                {remoteTree.length > 0 && (
                  <div className="remote-file-list">
                    {agentRemoteFiles.map(entry => (
                      <div key={entry.path} className={`file-row ${remoteFile?.path === entry.path ? "active" : ""}`}>
                        <button className="file-name" onClick={() => void agentGhOpenRemoteFile(entry.path)}>{entry.path}</button>
                      </div>
                    ))}
                    {agentRemoteFiles.length === 0 && <p className="muted small">Nenhum arquivo encontrado.</p>}
                  </div>
                )}
                {remoteFile && (
                  <div className="remote-editor">
                    <div className="panel-head">
                      <b>{remoteFile.path}</b>
                      <span className="muted small">{hasRemoteChanges(remoteFile) ? "alterado · não enviado" : "sem alterações"}</span>
                      <button className="primary small" disabled={ghBusy || !hasRemoteChanges(remoteFile)} onClick={() => void agentGhSaveRemoteFile()}>
                        <Save size={13} /> Salvar no GitHub…
                      </button>
                    </div>
                    <textarea
                      className="code-editor"
                      spellCheck={false}
                      value={remoteFile.content}
                      onChange={e => setRemoteFile({ ...remoteFile, content: e.target.value })}
                      placeholder="Conteúdo do arquivo remoto"
                    />
                  </div>
                )}
              </div>

              <label className="field">Mensagem de commit
                <input value={ghMessage} onChange={e => setGhMessage(e.target.value)} placeholder="feat: ... (vazia no arquivo único = edit: caminho)" /></label>
              <div className="row">
                <button disabled={ghBusy || !agentProject || !ghOwner || !ghRepo || !ghMessage.trim()} onClick={agentGhPrepareCommit}>
                  <GitCommit size={13} /> Preparar commit (prévia, sem enviar)
                </button>
                {prepared && <button onClick={() => setSideTab("preview")}><GitCommit size={13} /> Ver diff</button>}
              </div>

              {prepared && (
                <div className="commit-box">
                  <h4>{preparedSource === "github-file" ? "Commit do arquivo preparado — nada enviado ainda" : "Commit preparado — nada enviado ainda"}</h4>
                  <p><b>{prepared.message}</b> · {prepared.files.length} arquivo(s) · base {prepared.baseSha.slice(0, 7)} → {prepared.branch}</p>
                  <small className="muted">
                    {preparedSource === "github-file"
                      ? "Somente o arquivo editado será atualizado na branch; os demais arquivos do repositório ficam intactos. Revise o diff antes de autorizar."
                      : "Todos os arquivos locais serão incluídos; nada é removido no remoto. Revise o diff antes de autorizar."}
                  </small>
                  <label className="check"><input type="checkbox" checked={ghAuthorized} onChange={e => setGhAuthorized(e.target.checked)} />
                    Autorizo explicitamente enviar este commit para <code>{prepared.owner}/{prepared.repo}@{prepared.branch}</code></label>
                  <button className="danger" disabled={!ghAuthorized || ghBusy} onClick={agentGhPush}>Enviar commit autorizado</button>
                  <button className="primary" disabled={!ghAuthorized || ghBusy || !pushResult} onClick={agentGhCreatePullRequest}>Abrir Pull Request no GitHub</button>
                </div>
              )}

              {ghError && <div className="chat-error" role="alert"><b>GitHub</b><span>{ghError}</span></div>}
              {pushResult && <p className="ok-note">{pushResult}</p>}
              {prResult && <p className="ok-note">Pull Request aberto: #{prResult.number} · <a href={prResult.htmlUrl} target="_blank" rel="noopener noreferrer">Ver no GitHub</a></p>}
            </div>
          )}

          {sideTab === "settings" && (
            <div className="code-settings">
              <div className="panel-head">
                <b>Configurações</b>
                <span className="muted small">IA, conexões, memória e dispositivo</span>
              </div>
              <Tools />
            </div>
          )}

          {sideTab === "preview" && (
            <div className="panel">
              <div className="panel-head">
                <b>Prévia do diff</b>
                <button className="small" onClick={() => setSideTab("github")}><X size={12} /> Voltar</button>
              </div>
              {prepared ? (
                <>
                  <p className="muted small">
                    <b>{prepared.message}</b> · {prepared.files.length} arquivo(s) · {prepared.owner}/{prepared.repo}@{prepared.branch}
                  </p>
                  <pre className="diff-view">{prepared.diff || "(sem diferença)"}</pre>
                </>
              ) : previewChange ? (
                <>
                  <p className="muted small"><code>{previewChange.path}</code> · {previewChange.kind}</p>
                  <pre className="diff-view">{previewChange.diff || "(sem diferença)"}</pre>
                </>
              ) : (
                <p className="muted small">Nenhum diff preparado. Prepare um commit na aba GitHub para revisar antes de enviar.</p>
              )}
            </div>
          )}

          {/* Composer do agente (objetivo) */}
          <div className="code-composer">
            <p className="muted small" style={{ margin: 0 }}>
              Dica: escreva como pediria a um programador. Ex.: "crie um jogo da velha em HTML e teste".
            </p>
            {attachments.length > 0 && (
              <div className="attachment-row">
                {attachments.map((file, index) => (
                  <span key={`${file.name}-${index}`} className="attachment-chip">
                    <FileText size={11} /> {file.name}
                    <button
                      type="button"
                      aria-label={`Remover ${file.name}`}
                      onClick={() => setAttachments(previous => previous.filter((_, i) => i !== index))}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <textarea
              className="input code-input"
              rows={2}
              value={goal}
              onChange={event => setGoal(event.target.value)}
              placeholder="Peça uma alteração ou continue a conversa..."
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void run();
                }
              }}
            />

            <div className="composer-bar">
              <input
                ref={fileInputRef}
                type="file"
                hidden
                multiple
                accept=".txt,.md,.json,.ts,.tsx,.js,.jsx,.py,.java,.kt,.go,.rs,.css,.html,.xml,.yml,.yaml,.toml,.sql,.sh"
                onChange={event => { void attachFiles(event.target.files); event.target.value = ""; }}
              />
              <button type="button" className="icon-button" onClick={() => fileInputRef.current?.click()} title="Anexar contexto">
                <Plus size={15} />
              </button>

              <button
                type="button"
                className={`pill ${state.pairMode ? "warn" : ""}`}
                onClick={() => codeSession.setPairMode(!state.pairMode)}
                title="Pair aprova cada alteração; Acesso total aplica direto."
              >
                <Shield size={12} /> {state.pairMode ? "Aprovar cada ação" : "Acesso total"}
              </button>

              <span className="pill"><Cpu size={12} /> {getModelForProvider(settings)}</span>
              <span className="pill"><Zap size={12} /> Máximo</span>

              <span className="composer-spacer" />

              {running ? (
                <button type="button" className="send stop" onClick={() => codeSession.stop()} aria-label="Parar">
                  <Square size={14} />
                </button>
              ) : (
                <button type="button" className="send" onClick={() => void run()} disabled={!goal.trim()} aria-label="Enviar">
                  <ArrowUp size={16} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function FeedRow({ item }: { item: CodeFeedItem }) {
  if (item.kind === "user") {
    return <div className="code-msg-user">{item.text}</div>;
  }
  if (item.kind === "tool") {
    return (
      <div className="code-tool">
        <TerminalSquare size={12} />
        <div className="code-tool-body">
          <div className="code-tool-line"><b>{item.label}</b> <code>{item.text}</code></div>
          {item.detail && (
            <details className="code-tool-detail">
              <summary>resultado</summary>
              <pre>{item.detail}</pre>
            </details>
          )}
        </div>
      </div>
    );
  }
  if (item.kind === "verify") {
    return (
      <div className="code-tool verify">
        <Check size={12} />
        <div className="code-tool-body">
          <div className="code-tool-line"><b>{item.label}</b> {item.text}</div>
          {item.detail && (
            <details className="code-tool-detail">
              <summary>detalhes</summary>
              <pre>{item.detail}</pre>
            </details>
          )}
        </div>
      </div>
    );
  }
  if (item.kind === "review") {
    return <div className="code-msg review"><b>Revisão</b>{item.text}</div>;
  }
  if (item.kind === "error") {
    return <div className="code-msg error">{item.text}</div>;
  }
  if (item.kind === "note") {
    return <div className="code-note">{item.text}</div>;
  }
  return <div className="code-msg">{item.text}</div>;
}

function Stat(props: { label: string; value: string }) {
  return <div className="stat"><span>{props.label}</span><b>{props.value}</b></div>;
}

function downloadJson(filename: string, content: string): void {
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

void createProject;
void updateProject;
