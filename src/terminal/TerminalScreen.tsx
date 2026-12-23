import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot, Check, Download, FolderSync, GitBranch, GitPullRequest, HardDrive, ListChecks, Play,
  RefreshCw, Shield, Square, TerminalSquare, UploadCloud, X
} from "lucide-react";

import { LinuxTerminal } from "../studio/LinuxTerminal.tsx";
import { listProjects, type Project } from "../studio/projects.ts";
import { linuxVm } from "../studio/linuxVm.ts";
import { loadAiSettings, generateWithAi } from "../ai/aiSettings.ts";
import { appFetch } from "../app/capacitorFetch.ts";
import { loadAutonomy, saveAutonomy, type AutonomyConfig } from "../runtime/autonomy.ts";
import {
  runMission,
  type MissionEvent, type MissionResult, type MissionResume
} from "../runtime/MissionRunner.ts";
import { buildMissionReport } from "../runtime/missionReport.ts";
import { createRunnerTerminal } from "../runtime/runnerTerminal.ts";
import { buildRepoContext, formatRepoMemory } from "../runtime/repoContext.ts";
import { addRepoMemory, loadRepoMemory, repoKey } from "../runtime/repoMemory.ts";
import { loadRepoConventions, saveRepoConventions } from "../runtime/repoConventions.ts";
import {
  addLesson, clearLessons, findLessons, formatLessons, lessonsForScope, loadLessons, saveLessons
} from "../runtime/lessons.ts";
import { appendAudit, clearAudit, formatAuditTime, loadAudit, type AuditEntry } from "../runtime/auditLog.ts";
import {
  GitHubConnector, LocalAgentBridgeRunner, unifiedDiff, Verifier, DEV_MISSION_POLICY,
  planVerification, runStaticChecks, buildPrReviewPrompt, formatPrReviewComment, PR_REVIEW_SYSTEM_PROMPT,
  type GitHubIssue, type GitHubPullRequest, type VerificationSummary
} from "../devintelligence/index.ts";
import { LinuxVmCommandRunner } from "../studio/linuxVmRunner.ts";
import { DevCoreWorkspace } from "../runtime/devCoreWorkspace.ts";
import { useAiSettings } from "../ai/useAiSettings.ts";
import { importRepoToVm } from "../runtime/githubWorkspace.ts";
import { createVmMissionTerminal } from "../runtime/vmMissionTerminal.ts";
import { cleanRepoName } from "../runtime/repoName.ts";
import { runTeamMission, type TeamFileWorkspace } from "../runtime/teamMission.ts";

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

export default function TerminalScreen() {
  const [projects, setProjects] = useState<Project[]>(() => listProjects());
  const [projectId, setProjectId] = useState<string>("");

  // GitHub
  const [repoUrl, setRepoUrl] = useState("");
  const [branchInput, setBranchInput] = useState("");
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoMsg, setRepoMsg] = useState("");
  const [imported, setImported] = useState<ImportedRepo | null>(null);
  const [prs, setPrs] = useState<GitHubPullRequest[]>([]);
  const [issues, setIssues] = useState<GitHubIssue[]>([]);
  const [githubBusy, setGithubBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState("");
  const [reviewPr, setReviewPr] = useState<GitHubPullRequest | null>(null);
  const [reviewText, setReviewText] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewMsg, setReviewMsg] = useState("");
  const [mergeConfirm, setMergeConfirm] = useState<number | null>(null);
  const [issueBusy, setIssueBusy] = useState(false);
  const [issueMsg, setIssueMsg] = useState("");
  const [pushReview, setPushReview] = useState<{ text: string; ok: boolean } | null>(null);

  // Missão
  const [goal, setGoal] = useState("");
  const [missionRunning, setMissionRunning] = useState(false);
  const [teamRunning, setTeamRunning] = useState(false);
  const [events, setEvents] = useState<Array<{ type: string; text: string; step?: number }>>([]);
  const [mission, setMission] = useState<MissionResult | null>(null);
  const [missionError, setMissionError] = useState("");
  const [lastMission, setLastMission] = useState<LastMission | null>(() => readLastMission());
  const [checkpoint, setCheckpoint] = useState<(MissionCheckpointState) | null>(() => {
    try {
      const raw = localStorage.getItem(CHECKPOINT_KEY);
      return raw ? JSON.parse(raw) as MissionCheckpointState : null;
    } catch { return null; }
  });
  const [missionPlan, setMissionPlan] = useState("");
  const [conventionsDraft, setConventionsDraft] = useState("");
  const [lessons, setLessons] = useState(() => loadLessons());
  const [pendingCommand, setPendingCommand] = useState<string | null>(null);
  const commandResolver = useRef<((approved: boolean) => void) | null>(null);
  const [diffs, setDiffs] = useState<Array<{ path: string; diff: string }>>([]);
  const [autonomy, setAutonomy] = useState<AutonomyConfig>(() => loadAutonomy());
  const stopRef = useRef(false);

  // Verificação (Dev Core remoto tem toolchain real)
  const [devCoreUrl, setDevCoreUrl] = useState(() => localStorage.getItem(DEVCORE_KEY) ?? "");
  const [verifyCommand, setVerifyCommand] = useState(() => localStorage.getItem(VERIFY_KEY) ?? "");
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verification, setVerification] = useState<VerificationSummary | null>(null);
  const [verifyError, setVerifyError] = useState("");
  const [workspaceFiles, setWorkspaceFiles] = useState<Record<string, string> | null>(null);

  const [audit, setAudit] = useState<AuditEntry[]>(() => loadAudit());
  const [autoPublish, setAutoPublish] = useState(() => localStorage.getItem("nexora.autoPublish") === "true");
  const [executor, setExecutor] = useState<"vm" | "devcore">(
    () => (localStorage.getItem("nexora.mission.executor") === "devcore" ? "devcore" : "vm")
  );
  const [publishRequested, setPublishRequested] = useState(0);
  const { settings } = useAiSettings();
  const githubToken = settings.githubToken;

  useEffect(() => { setProjects(listProjects()); }, []);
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

  // Arquivos atuais para as checagens: VM (depois de uma missão) > repo importado > projeto.
  const filesForChecks = useMemo(
    () => workspaceFiles ?? imported?.files ?? project?.files ?? {},
    [workspaceFiles, imported, project]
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

  // O token é lido a cada requisição: mudar nas Configurações vale na hora.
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

  function recordAudit(kind: Parameters<typeof appendAudit>[0]["kind"], detail: string) {
    setAudit(appendAudit({ kind, detail }));
  }

  // ------------------------------------------------------------------ GitHub

  async function importRepo() {
    const raw = repoUrl.trim();
    if (!raw || repoBusy) return;
    const m = raw.match(/github\.com\/([^/]+)\/([^/#?]+)/i) || raw.match(/^([^/\s]+)\/([^/\s]+)$/);
    if (!m) { setRepoMsg("Use owner/repo ou URL do GitHub."); return; }
    const owner = cleanRepoName(m[1]);
    const repo = cleanRepoName(m[2].replace(/\.git$/i, ""));
    setRepoBusy(true);
    setRepoMsg("Importando repositório...");
    setPrs([]);
    setIssues([]);
    try {
      const { files, branch } = await importRepoToVm(owner, repo, loadAiSettings().githubToken, {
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

      // Portal de revisão final: a IA revisa o diff antes de abrir o PR.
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
      setPrs(await github.listPullRequests(imported.owner, imported.repo));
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
      setIssues(await github.listIssues(imported.owner, imported.repo));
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

  async function mergePr(pr: GitHubPullRequest) {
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

  async function generatePrReview(pr: GitHubPullRequest) {
    if (!imported || reviewBusy) return;
    setReviewBusy(true);
    setReviewPr(pr);
    setReviewText("");
    setReviewMsg("");
    try {
      const files = await github.listPullRequestFiles(imported.owner, imported.repo, pr.number, 30);
      if (files.length === 0) throw new Error("Nenhum arquivo alterado nesse PR.");
      const response = await generateWithAi(buildPrReviewPrompt(pr, files), {
        maxTokens: 1200,
        temperature: 0.2,
        systemPrompt: PR_REVIEW_SYSTEM_PROMPT
      });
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
        formatPrReviewComment(reviewText)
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

  async function pullDevCoreFiles(workspace: DevCoreWorkspace): Promise<Record<string, string>> {
    const paths = await workspace.listFiles();
    const files: Record<string, string> = {};
    for (const path of paths.slice(0, 500)) {
      try { files[path] = await workspace.read(path); } catch { /* ignora */ }
    }
    return files;
  }

  async function pullWorkspace(): Promise<Record<string, string>> {
    const current = await linuxVm.pullFromVm();
    setWorkspaceFiles(current);
    setVerification(null);
    return current;
  }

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

  /** Verificação real usada pela equipe: puxa os arquivos da VM e roda o plano detectado. */
  async function verifyWorkspace(): Promise<{ ok: boolean; output: string }> {
    const current = await pullWorkspace();
    const checks = planVerification(current);
    if (checks.length === 0) {
      return { ok: true, output: "Nenhuma verificação automática detectada nos arquivos atuais." };
    }
    const remote = devCoreUrl.trim();
    const runner = remote
      ? new LocalAgentBridgeRunner(remote, undefined, appFetch)
      : new LinuxVmCommandRunner();
    const verifier = new Verifier(runner, {
      cwd: remote ? "." : "/workspace",
      authorized: true,
      timeoutMs: 300000
    });
    const summary = await verifier.verify(current, checks);
    setVerification(summary);
    return { ok: summary.ok, output: summary.text };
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

    const baseFiles = workspaceFiles ?? imported?.files ?? project?.files ?? {};
    const repo = imported ? repoKey(imported.owner, imported.repo) : "";

    try {
      // Garante que a VM tem o projeto antes da equipe editar.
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
          generate: async (prompt, options) => {
            const response = await generateWithAi(prompt, {
              maxTokens: options?.maxTokens ?? 1200,
              temperature: 0.2,
              systemPrompt: options?.systemPrompt,
              model: options?.model
            });
            return response.text;
          }
        },
        terminal: createVmMissionTerminal({
          importRepo: async (owner, repoName) => {
            const { files, branch } = await importRepoToVm(owner, repoName, loadAiSettings().githubToken);
            setImported(previous => previous ?? { owner, repo: repoName, branch, files });
            recordAudit("github-import", `${owner}/${repoName} (${Object.keys(files).length} arquivos, pela equipe)`);
            return `Repositório ${owner}/${repoName} importado para /workspace (branch ${branch}, ${Object.keys(files).length} arquivos).`;
          },
          initialImported: imported ? [`${imported.owner}/${imported.repo}`] : []
        }),
        files: createVmFilesWorkspace(baseFiles),
        verify: verifyWorkspace,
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

  // Publica depois que o estado da missão já está atualizado (usa o resumo novo).
  useEffect(() => {
    if (publishRequested === 0) return;
    if (!autoPublish || !imported || !githubToken || !mission?.ok) return;
    void pushToGitHub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publishRequested]);

  function openAiSettings() {
    try { window.dispatchEvent(new CustomEvent("nexora:navigate", { detail: "tools" })); } catch { /* noop */ }
  }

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

    const baseFiles = imported?.files ?? project?.files ?? {};
    const repo = imported ? repoKey(imported.owner, imported.repo) : "";

    // Contexto: árvore + arquivos relevantes + memória do repositório.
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

    // Dev Core: comandos e arquivos no mesmo servidor com toolchain real.
    const devCoreTarget = executor === "devcore" ? devCoreUrl.trim() : "";
    const useDevCore = devCoreTarget.length > 0;
    const devCoreFiles = useDevCore ? new DevCoreWorkspace(devCoreTarget, appFetch) : null;
    if (devCoreFiles) {
      for (const [path, content] of Object.entries(baseFiles)) {
        try { await devCoreFiles.write(path, content); } catch { /* arquivo individual falhou */ }
      }
    }

    try {
      for (let round = 0; ; round++) {
        const result = await runMission({
          goal: currentObjective,
          autonomy,
          repo: imported ? { owner: imported.owner, repo: imported.repo } : null,
          // Retomada/correção NÃO reenviam os arquivos base (apagaria as edições).
          files: resume || round > 0 || useDevCore ? undefined : (Object.keys(baseFiles).length > 0 ? baseFiles : undefined),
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
          // Autonomia manual: cada comando precisa de aprovação no painel.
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
          workspace: devCoreFiles ?? {
            read: path => linuxVm.readWorkspaceFile(path),
            write: async (path, content) => { await linuxVm.writeWorkspaceFile(path, content); },
            list: () => Object.keys(baseFiles)
          },
          ai: {
            generate: async (prompt, options) => {
              const res = await generateWithAi(prompt, {
                maxTokens: options?.maxTokens ?? 300,
                temperature: 0.2,
                systemPrompt: options?.systemPrompt
              });
              return res.text;
            }
          },
          terminal: useDevCore
            ? createRunnerTerminal(
                new LocalAgentBridgeRunner(devCoreTarget, DEV_MISSION_POLICY, appFetch),
                { cwd: ".", authorized: true }
              )
            : createVmMissionTerminal({
                importRepo: async (owner, repoName) => {
                  const { files, branch } = await importRepoToVm(owner, repoName, loadAiSettings().githubToken, {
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

        // Auto-correção: só com executor remoto (toolchain real) e autonomia.
        const canAutoFix = autonomy.terminal && devCoreUrl.trim().length > 0 && round < 1;
        if (!canAutoFix || stopRef.current) break;

        const verificationResult = await runVerification();
        if (!verificationResult || verificationResult.ok) break;

        currentObjective = [
          "A verificação do projeto falhou. Corrija os arquivos em /workspace.",
          "",
          "Evidências (saída real):",
          verificationResult.text.slice(-5000)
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

      // Diff real do workspace depois da missão.
      if (Object.keys(baseFiles).length > 0) {
        try {
          const current = devCoreFiles ? await pullDevCoreFiles(devCoreFiles) : await pullWorkspace();
          if (devCoreFiles) setWorkspaceFiles(current);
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
    // Retomada exata: continua do último passo salvo, sem recomeçar.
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

  // ------------------------------------------------------------- verificação

  async function runVerification(): Promise<VerificationSummary | null> {
    if (verifyBusy) return null;
    setVerifyBusy(true);
    setVerifyError("");
    try {
      const current = await linuxVm.pullFromVm();
      setWorkspaceFiles(current);

      const checks = planVerification(current);
      const extra = verifyCommand.trim();
      if (extra && !checks.some(check => check.command === extra)) {
        checks.push({
          id: "manual", label: "Comando manual", command: extra,
          kind: "test", required: false, reason: "comando informado por você"
        });
      }
      if (checks.length === 0) {
        setVerifyError("Nenhuma verificação detectada nos arquivos atuais.");
        return null;
      }

      const remote = devCoreUrl.trim();
      const runner = remote
        ? new LocalAgentBridgeRunner(remote, undefined, appFetch)
        : new LinuxVmCommandRunner();
      const verifier = new Verifier(runner, {
        cwd: remote ? "." : "/workspace",
        authorized: true,
        timeoutMs: 300000
      });
      const summary = await verifier.verify(current, checks);
      setVerification(summary);
      recordAudit(
        summary.ok ? "mission" : "error",
        `verificação: ${summary.checks.filter(c => c.status === "ok").length}/${summary.checks.length} ok`
      );
      return summary;
    } catch (error) {
      setVerifyError(error instanceof Error ? error.message : String(error));
      return null;
    } finally {
      setVerifyBusy(false);
    }
  }

  async function verifyNow() {
    await runVerification();
  }

  function fixFromVerification() {
    const evidence = verification?.text
      ?? staticFindings.map(f => `${f.path}:${f.line} ${f.message}`).join("\n");
    const objective = [
      "A verificação do projeto falhou. Corrija os arquivos em /workspace.",
      "",
      "Evidências (saída real):",
      evidence.slice(-6000)
    ].join("\n");
    setGoal(objective);
    void runMissionNow(objective);
  }

  // ------------------------------------------------------------------- view

  const activity = [
    {
      title: "Autonomia",
      detail: `Terminal ${autonomy.terminal ? "livre" : "manual"} · GitHub leitura ${autonomy.githubRead ? "livre" : "manual"} · envio ${autonomy.githubWrite ? "livre" : "sob clique"} · até ${autonomy.maxSteps} passos.`
    },
    {
      title: "Workspace",
      detail: imported
        ? `${imported.owner}/${imported.repo} · ${Object.keys(imported.files).length} arquivo(s) importado(s)`
        : project
          ? `${project.name} · ${Object.keys(project.files).length} arquivo(s)`
          : "Sem projeto. Importe um repositório ou crie um projeto no Studio."
    },
    {
      title: "Executor de verificação",
      detail: devCoreUrl.trim()
        ? `Dev Core remoto: ${devCoreUrl.trim()}`
        : "Terminal Linux embutido (BusyBox: sem Node/Python/Git). Configure um Dev Core para testar projetos reais."
    }
  ];

  return (
    <div className="terminal-screen">
      <div className="terminal-hero">
        <div>
          <h2>Terminal <span>NEXORA</span></h2>
          <p>
            Dê um objetivo à NEXORA e ela trabalha no terminal como uma programadora:
            importa o repositório, executa comandos, lê os erros, testa e abre o Pull Request.
          </p>
        </div>
        <div className="terminal-badges">
          <span className="badge live"><i /> autonomia</span>
          <span className="badge"><HardDrive size={12} /> Linux VM</span>
          <span className="badge"><Shield size={12} /> sandbox</span>
        </div>
      </div>

      <div className="terminal-layout">
        <div className="terminal-main panel">
          <div className="panel-head">
            <b>Shell Linux</b>
            <div className="row">
              <label className="muted small" htmlFor="terminal-project">Projeto</label>
              <select id="terminal-project" value={project?.id ?? ""} onChange={e => setProjectId(e.target.value)}>
                {projects.length === 0 && <option value="">Sem projetos</option>}
                {projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
              <button className="small" onClick={refreshProjects}><RefreshCw size={12} /> Atualizar</button>
            </div>
          </div>
          <LinuxTerminal project={project} />
        </div>

        <div className="terminal-side">
          {/* ---------------------------------------------------- missão */}
          <div className="panel">
            <div className="panel-head">
              <b>Missão da NEXORA</b>
              <span className="muted small">
                passos {events.filter(event => event.type === "command" || event.type === "action").length}/{autonomy.maxSteps}
              </span>
              <Bot size={14} color="#7cf7d4" />
            </div>
            <label className="field">Objetivo
              <textarea
                className="input"
                rows={3}
                value={goal}
                onChange={e => setGoal(e.target.value)}
                placeholder="Ex.: leia o README e crie testes para src/chat"
              />
            </label>
            <label className="field">Executor da missão
              <select
                value={executor}
                onChange={e => {
                  const value = e.target.value === "devcore" ? "devcore" : "vm";
                  setExecutor(value);
                  try { localStorage.setItem("nexora.mission.executor", value); } catch { /* noop */ }
                }}
              >
                <option value="vm">Linux VM (embutido)</option>
                <option value="devcore" disabled={!devCoreUrl.trim()}>
                  Dev Core {devCoreUrl.trim() ? "" : "(configure a URL abaixo)"}
                </option>
              </select>
            </label>

            <div className="row">
              <button className="primary small" onClick={() => void runMissionNow()} disabled={missionRunning || !goal.trim()}>
                <Play size={12} /> {missionRunning ? "Trabalhando..." : "Executar missão"}
              </button>
              <button className="small" onClick={() => void runTeamNow()} disabled={teamRunning || missionRunning || !goal.trim()}>
                <Bot size={12} /> {teamRunning ? "Equipe trabalhando..." : "Equipe NEXORA"}
              </button>
              <button className="small" onClick={() => { stopRef.current = true; }} disabled={!missionRunning}>
                <Square size={12} /> Parar
              </button>
              {(checkpoint || lastMission) && (
                <button className="small" onClick={resumeLastMission} disabled={missionRunning} title={checkpoint?.goal ?? lastMission?.goal}>
                  <ListChecks size={12} /> Continuar última
                </button>
              )}
            </div>

            {pendingCommand && (
              <div className="approval-card">
                <div className="panel-head">
                  <b>Aprovar comando</b>
                  <span className="muted small">autonomia manual</span>
                </div>
                <pre className="diff-view">{pendingCommand}</pre>
                <div className="row">
                  <button className="primary small" onClick={() => resolveCommand(true)}><Check size={12} /> Executar</button>
                  <button className="danger small" onClick={() => resolveCommand(false)}><X size={12} /> Rejeitar</button>
                </div>
              </div>
            )}

            {missionError && <div className="chat-error" role="alert"><b>Erro</b><span>{missionError}</span></div>}

            {events.length > 0 && (
              <div className="mission-log">
                {events.map((event, index) => (
                  <div key={index} className={`mission-line ${event.type}`}>
                    <span className="mission-step">{event.step ? `#${event.step}` : "·"}</span>
                    <span>{event.type === "command" ? `$ ${event.text}` : event.text}</span>
                  </div>
                ))}
              </div>
            )}

            {mission && (
              <>
                <p className={mission.ok ? "ok-note" : "warn-note"}>
                  {mission.ok ? "Missão concluída" : "Missão encerrada com pendências"} · {mission.steps.length} passo(s) · {mission.summary}
                </p>
                <div className="row">
                  <button className="small" onClick={downloadMissionReport}>
                    <Download size={12} /> Relatório da missão
                  </button>
                  {!mission.ok && imported && (
                    <button className="small" onClick={() => void createIssueFromFailure()} disabled={issueBusy}>
                      <GitBranch size={12} /> {issueBusy ? "Criando issue..." : "Criar issue com o erro"}
                    </button>
                  )}
                </div>
                {issueMsg && <p className="muted small">{issueMsg}</p>}
              </>
            )}

            {diffs.length > 0 && (
              <details className="diff-details" open={diffs.length <= 3}>
                <summary>{diffs.length} arquivo(s) alterado(s) · ver diff</summary>
                {diffs.map(item => (
                  <div key={item.path} className="change-row">
                    <div className="change-head"><code>{item.path}</code></div>
                    <pre className="diff-view">{item.diff}</pre>
                  </div>
                ))}
              </details>
            )}
          </div>

          {/* ------------------------------------------------- verificação */}
          <div className="panel">
            <div className="panel-head">
              <b>Testador NEXORA</b>
              <Check size={14} color="#7cf7d4" />
            </div>
            <label className="field">NEXORA Dev Core (executor remoto, opcional)
              <input
                value={devCoreUrl}
                onChange={e => setDevCoreUrl(e.target.value)}
                placeholder="http://127.0.0.1:9932"
                autoComplete="off"
              />
            </label>
            <label className="field">Comando extra (opcional)
              <input
                value={verifyCommand}
                onChange={e => setVerifyCommand(e.target.value)}
                placeholder="npm test"
                autoComplete="off"
              />
            </label>

            <div className="check-list">
              {plannedChecks.length === 0 && (
                <p className="muted small">Nenhuma verificação detectada. Importe um projeto/repositório ou informe um comando.</p>
              )}
              {plannedChecks.map(check => {
                const result = verification?.checks.find(item => item.check.id === check.id);
                return (
                  <div key={check.id} className="check-row">
                    <span className={`dot ${result ? (result.status === "ok" ? "" : "warn") : "idle"}`} />
                    <span className="check-label">
                      <b>{check.label}</b>
                      <small><code>{check.command}</code> · {check.required ? "obrigatória" : "opcional"}</small>
                    </span>
                    {result && (
                      <span className={result.status === "ok" ? "ok-note" : "warn-note"}>
                        {result.status === "ok" ? "ok" : result.status}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="row">
              <button className="primary small" onClick={() => void verifyNow()} disabled={verifyBusy || plannedChecks.length === 0}>
                <Play size={12} /> {verifyBusy ? "Testando..." : "Verificar tudo"}
              </button>
              {(verification && !verification.ok) || staticFindings.some(f => f.severity === "error") ? (
                <button className="small" onClick={fixFromVerification} disabled={missionRunning}>
                  <Bot size={12} /> Corrigir com a IA
                </button>
              ) : null}
              {verification && (
                <span className={verification.ok ? "ok-note" : "warn-note"}>
                  {verification.ok ? "tudo passou" : `${verification.failed.length} falha(s)`}
                </span>
              )}
            </div>

            {verifyError && <div className="chat-error" role="alert"><b>Erro</b><span>{verifyError}</span></div>}

            {staticFindings.length > 0 && (
              <details className="diff-details" open={staticFindings.some(f => f.severity === "error")}>
                <summary>{staticFindings.length} achado(s) estático(s)</summary>
                <div className="findings">
                  {staticFindings.map((finding, index) => (
                    <div key={index} className={`finding ${finding.severity}`}>
                      <code>{finding.path}:{finding.line}</code> {finding.message}
                    </div>
                  ))}
                </div>
              </details>
            )}

            {verification && (
              <details className="diff-details" open={!verification.ok}>
                <summary>Relatório da verificação</summary>
                <pre className="lab-console" style={{ maxHeight: 260 }}>{verification.text}</pre>
              </details>
            )}

            <p className="muted small">
              Roda as verificações detectadas (testes, typecheck, lint, build) e checagens estáticas.
              Sem Dev Core, usa o Linux embutido (BusyBox). Para testar projetos reais aponte para um Dev Core
              na sua VPS/PC (<code>node agent/src/serve.ts /caminho/do/projeto</code>).
            </p>
          </div>

          {/* ---------------------------------------------------- GitHub */}
          <div className="panel">
            <div className="panel-head">
              <b>Repositório GitHub</b>
              <GitBranch size={14} color="#7cf7d4" />
            </div>
            {!githubToken && (
              <div className="chat-error" role="status">
                <b>Token do GitHub não configurado</b>
                <span>Importar repositório público funciona. Para enviar código e abrir PR, conecte um token.</span>
                <button className="small" style={{ alignSelf: "flex-start", marginTop: 4 }} onClick={openAiSettings}>
                  Configurar token
                </button>
              </div>
            )}

            <label className="field">Repositório (owner/repo ou URL)
              <input value={repoUrl} onChange={e => setRepoUrl(e.target.value)} placeholder="Edrim2/Nexora-IA" />
            </label>
            <label className="field">Branch (opcional; vazio = branch padrão)
              <input value={branchInput} onChange={e => setBranchInput(e.target.value)} placeholder="main" spellCheck={false} />
            </label>
            <div className="row">
              <button className="small" onClick={() => void importRepo()} disabled={repoBusy || !repoUrl.trim()}>
                <FolderSync size={12} /> {repoBusy ? "Importando..." : "Importar"}
              </button>
              <button className="small" onClick={() => void pushToGitHub()} disabled={!imported || githubBusy}>
                <UploadCloud size={12} /> Enviar e abrir PR
              </button>
              {pushReview && !pushReview.ok && (
                <button className="danger small" onClick={() => void pushToGitHub({ skipReview: true })} disabled={!imported || githubBusy}>
                  Enviar mesmo assim
                </button>
              )}
              <button className="small" onClick={() => void loadPullRequests()} disabled={!imported || githubBusy}>
                <GitPullRequest size={12} /> PRs
              </button>
              <button className="small" onClick={() => void loadIssues()} disabled={!imported || githubBusy}>
                <ListChecks size={12} /> Issues
              </button>
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={autoPublish}
                onChange={e => {
                  setAutoPublish(e.target.checked);
                  try { localStorage.setItem("nexora.autoPublish", String(e.target.checked)); } catch { /* noop */ }
                }}
              />
              Enviar e abrir PR ao concluir a missão
            </label>

            {repoMsg && <p className="muted small">{repoMsg}</p>}
            {pushMsg && <p className="muted small">{pushMsg}</p>}
            {pushMsg && /token/i.test(pushMsg) && (
              <button className="small" style={{ alignSelf: "flex-start" }} onClick={openAiSettings}>
                Configurar token
              </button>
            )}
            {pushReview && (
              <details className="diff-details" open={!pushReview.ok}>
                <summary className={pushReview.ok ? "ok-note" : "warn-note"}>
                  Revisão final: {pushReview.ok ? "aprovada" : "problemas encontrados"}
                </summary>
                <pre className="lab-console" style={{ maxHeight: 200 }}>{pushReview.text}</pre>
              </details>
            )}

            {prs.length > 0 && (
              <div className="repo-list">
                {prs.map(pr => (
                  <div key={pr.number} className="repo-row">
                    <a href={pr.htmlUrl} target="_blank" rel="noreferrer">
                      <b>#{pr.number} {pr.title}</b>
                      <small>{pr.head} → {pr.base}</small>
                    </a>
                    <button className="small" onClick={() => void generatePrReview(pr)} disabled={reviewBusy}>
                      Revisar
                    </button>
                    {mergeConfirm === pr.number ? (
                      <>
                        <button className="danger small" onClick={() => void mergePr(pr)} disabled={githubBusy}>
                          Confirmar
                        </button>
                        <button className="small" onClick={() => setMergeConfirm(null)}>
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <button className="small" onClick={() => setMergeConfirm(pr.number)} disabled={githubBusy}>
                        Mesclar
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {reviewPr && (
              <div className="review-card">
                <div className="panel-head">
                  <b>Revisão do PR #{reviewPr.number}</b>
                  <button className="small" onClick={() => { setReviewPr(null); setReviewText(""); setReviewMsg(""); }}>
                    Fechar
                  </button>
                </div>
                {reviewText ? (
                  <pre className="lab-console" style={{ maxHeight: 220 }}>{reviewText}</pre>
                ) : (
                  <p className="muted small">{reviewBusy ? "Analisando o PR..." : "(sem revisão)"}</p>
                )}
                <div className="row">
                  <button className="primary small" onClick={() => void publishPrReview()} disabled={reviewBusy || !reviewText.trim()}>
                    Publicar comentário
                  </button>
                  <button className="small" onClick={() => void generatePrReview(reviewPr)} disabled={reviewBusy}>
                    Gerar de novo
                  </button>
                </div>
                {reviewMsg && <p className="muted small">{reviewMsg}</p>}
              </div>
            )}

            {issues.length > 0 && (
              <div className="repo-list">
                {issues.map(issue => (
                  <button
                    key={issue.number}
                    className="repo-row"
                    onClick={() => setGoal(`${issue.title}\n\n${issue.body}`.trim())}
                    title="Usar esta issue como objetivo da missão"
                  >
                    <span><b>#{issue.number} {issue.title}</b><small>{issue.labels.join(", ") || issue.user}</small></span>
                  </button>
                ))}
              </div>
            )}

            <p className="muted small">
              O token do GitHub é lido de Configurações → IA. O envio cria uma branch nova, um commit e um Pull Request
              (nunca push direto na branch principal).
            </p>
          </div>

          {/* ------------------------------------------------- autonomia */}
          <details className="panel collapsible-panel">
            <summary>
              <TerminalSquare size={14} color="#7cf7d4" />
              Autonomia e lições
            </summary>
            <label className="check">
              <input type="checkbox" checked={autonomy.terminal} onChange={e => setAutonomyPatch({ terminal: e.target.checked })} />
              Executar comandos no terminal sem pedir permissão
            </label>
            <label className="check">
              <input type="checkbox" checked={autonomy.githubRead} onChange={e => setAutonomyPatch({ githubRead: e.target.checked })} />
              Importar repositórios do GitHub
            </label>
            <label className="check">
              <input type="checkbox" checked={autonomy.githubWrite} onChange={e => setAutonomyPatch({ githubWrite: e.target.checked })} />
              Enviar commits ao GitHub sem clique
            </label>
            <label className="field">Máximo de passos por missão
              <input
                type="number"
                min={3}
                max={40}
                value={autonomy.maxSteps}
                onChange={e => setAutonomyPatch({ maxSteps: Number(e.target.value) })}
              />
            </label>
            <label className="field">Convenções do repositório (entram no contexto)
              <textarea
                className="input"
                rows={2}
                value={conventionsDraft}
                onChange={e => setConventionsDraft(e.target.value)}
                placeholder="Ex.: testes com node --test; não editar generated/"
                disabled={!imported}
              />
            </label>
            <div className="row">
              <button
                className="small"
                disabled={!imported}
                onClick={() => {
                  if (!activeRepoId) return;
                  saveRepoConventions(activeRepoId, conventionsDraft);
                  setPushMsg("Convenções salvas para este repositório.");
                }}
              >
                Salvar convenções
              </button>
            </div>

            <div className="activity-feed">
              {activity.map((item, index) => (
                <div key={index} className="activity-item">
                  <span className="dot" />
                  <div><b>{item.title}</b><span>{item.detail}</span></div>
                </div>
              ))}
            </div>

            <details className="diff-details">
              <summary>{lessons.length} lição(ões) aprendida(s)</summary>
              <div className="findings">
                {lessons.length === 0 && <div className="finding">Nada aprendido ainda.</div>}
                {lessons.slice(0, 12).map(lesson => (
                  <div key={lesson.id} className="finding">
                    <code>{lesson.errorSignature}</code> → {lesson.method}
                    <span className="muted"> ({lesson.successes}x)</span>
                  </div>
                ))}
              </div>
              <button className="small" onClick={() => { clearLessons(); setLessons([]); }}>Apagar lições</button>
            </details>

            <p className="muted small">
              Mesmo com autonomia total, comandos destrutivos são bloqueados. Nada é simulado: cada passo mostra a saída real.
            </p>
          </details>

          {/* ------------------------------------------------- auditoria */}
          <details className="panel collapsible-panel">
            <summary>Atividade recente</summary>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button className="small" onClick={() => { clearAudit(); setAudit([]); }}>Limpar</button>
            </div>
            {audit.length === 0 && <p className="muted small">Nada registrado ainda.</p>}
            <div className="activity-feed">
              {audit.slice(0, 8).map((entry, index) => (
                <div key={index} className="activity-item">
                  <span className={`dot ${entry.kind === "error" ? "warn" : ""}`} />
                  <div>
                    <b>{entry.kind} · {formatAuditTime(entry.at)}</b>
                    <span>{entry.detail}</span>
                  </div>
                </div>
              ))}
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}
