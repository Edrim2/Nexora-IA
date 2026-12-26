import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot, ChevronDown, ChevronRight, Circle, Cpu, FilePlus, FolderGit2, GitBranch,
  GitCommit, History, HardDrive, KeyRound, Play, RefreshCw, Save, Search, ShieldCheck,
  Square, Pause, Trash2, Download, Upload, Plus, PackageCheck, Terminal
} from "lucide-react";

import { generateWithAi, getAiCore } from "../ai/aiSettings.ts";
import { useDialog } from "../app/dialogs.tsx";
import { appFetch } from "../app/capacitorFetch.ts";
import { CHAT_DEFAULT_MAX_TOKENS, trimHistory } from "../ai/localAiContract.ts";
import { LinuxTerminal } from "./LinuxTerminal.tsx";
import {
  DevBrain, FunctionCodeAssistant, GitHubConnector, LocalAgentBridgeRunner, MemoryWorkspace,
  ProjectMemory, RepoAnalyzer, TestRunner, unifiedDiff,
  type CommandRunner, type DevReport, type FileChange, type GitHubRepository,
  type PreparedCommit, type RepoAnalysis, type TestRunSummary
} from "../devintelligence/index.ts";
import { LinuxVmCommandRunner } from "./linuxVmRunner.ts";
import {
  applyPushedRemoteFile, buildFileCommitChanges, defaultCommitMessage,
  filterRemoteFiles, hasRemoteChanges, type RemoteFileEdit, type RemoteTreeEntry
} from "../devintelligence/githubFileEdit.ts";
import type { AgentState } from "../devintelligence/DevBrain.ts";
import { nexoraRuntime } from "../runtime/Runtime.ts";
import {
  createProject, deleteProject, duplicateProject, exportProject, getProject,
  importProject, listProjects, updateProject, type Project
} from "./projects.ts";

type Tab = "projects" | "files" | "github" | "chat" | "changes" | "tests" | "diagnostic" | "preview" | "agent" | "linux";

const TABS: { id: Tab; label: string; icon: typeof Bot }[] = [
  { id: "projects", label: "Projetos", icon: PackageCheck },
  { id: "files", label: "Arquivos", icon: FilePlus },
  { id: "github", label: "GitHub", icon: FolderGit2 },
  { id: "chat", label: "Chat dev", icon: Bot },
  { id: "agent", label: "Agente", icon: Cpu },
  { id: "tests", label: "Testes", icon: Terminal },
  { id: "changes", label: "Alterações", icon: History },
  { id: "diagnostic", label: "Diagnóstico", icon: ShieldCheck },
  { id: "preview", label: "Prévia", icon: GitCommit },
  { id: "linux", label: "Linux VM", icon: HardDrive }
];

const CODING_SYSTEM_PROMPT =
  "Você é o NEXORA DEV INTELLIGENCE, um engenheiro de software. " +
  "Responda em português. Seja preciso, não invente APIs nem resultados de testes. " +
  "Quando sugerir código, entregue código completo e aplicável.";

export default function Studio() {
  const [tab, setTab] = useState<Tab>("projects");
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  // ---- workspace
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [editorValue, setEditorValue] = useState("");
  const [dirty, setDirty] = useState(false);
  const [fileQuery, setFileQuery] = useState("");

  // ---- agent
  const [goal, setGoal] = useState("");
  const [authorizeTests, setAuthorizeTests] = useState(false);
  const [mode, setMode] = useState<"apply" | "propose" | "dry-run">("apply");
  const [agentState, setAgentState] = useState<AgentState>("idle");
  const [report, setReport] = useState<DevReport | null>(null);
  const [running, setRunning] = useState(false);
  const brainRef = useRef<DevBrain | null>(null);

  // ---- tests
  const [bridgeUrl, setBridgeUrl] = useState(() => localStorage.getItem("nexora.devcore.url") ?? "");
  const [testSummary, setTestSummary] = useState<TestRunSummary | null>(null);
  const [testsBusy, setTestsBusy] = useState(false);
  const [testsAuthorized, setTestsAuthorized] = useState(() => {
    try { return JSON.parse(localStorage.getItem("nexora.ai.settings.v1") ?? "{}")?.terminalAutonomy === true; } catch { return false; }
  });

  // ---- github
  const [ghToken, setGhToken] = useState("");
  const [ghOwner, setGhOwner] = useState("");
  const [ghRepo, setGhRepo] = useState("");
  const [ghBranch, setGhBranch] = useState("main");
  const [repos, setRepos] = useState<GitHubRepository[]>([]);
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

  // ---- changes
  const [changes, setChanges] = useState<FileChange[]>([]);
  const [previewChange, setPreviewChange] = useState<FileChange | null>(null);

  // ---- diagnostic
  const [analysis, setAnalysis] = useState<RepoAnalysis | null>(null);
  const [memorySize, setMemorySize] = useState(0);
  const [diagBusy, setDiagBusy] = useState(false);

  // ---- chat
  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState<Array<{ role: "user" | "assistant"; content: string }>>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState("");
  const chatAbortRef = useRef<AbortController | null>(null);
  const dialog = useDialog();

  const project = useMemo(() => projects.find(p => p.id === projectId) ?? null, [projects, projectId]);

  const workspace = useMemo(() => {
    if (!project) return null;
    return new MemoryWorkspace(project.name, { ...project.files }, () => { /* persisted on save */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, tick]);

  const persistWorkspace = useCallback(() => {
    if (!workspace || !project) return;
    updateProject(project.id, { files: workspace.toJSON() });
    setProjects(listProjects());
  }, [workspace, project]);

  useEffect(() => { setProjects(listProjects()); }, []);

  const connector = useMemo(() => new GitHubConnector({ tokenProvider: () => ghToken || null }), [ghToken]);
  const remoteFiles = useMemo(() => filterRemoteFiles(remoteTree, remoteQuery), [remoteTree, remoteQuery]);
  const memory = useMemo(
    () => new ProjectMemory(project?.name ?? "nexora-studio"),
    [project?.name]
  );

  const commandRunner: CommandRunner = useMemo(() => {
    if (bridgeUrl.trim()) return new LocalAgentBridgeRunner(bridgeUrl.trim(), undefined, appFetch);
    // Fallback: terminal Linux embutido (VM v86). Permite a IA executar comandos no sandbox.
    return new LinuxVmCommandRunner();
  }, [bridgeUrl]);

  // ------------------------------------------------------------ projetos

  function refreshProjects() { setProjects(listProjects()); }

  function openProject(id: string) {
    setProjectId(id); setSelectedPath(null); setChanges([]); setReport(null); setTab("files");
  }

  // -------------------------------------------------------------- arquivos

  const fileList = useMemo(() => {
    if (!workspace) return [];
    const paths = workspace.paths();
    const q = fileQuery.trim().toLowerCase();
    return q ? paths.filter(p => p.toLowerCase().includes(q)) : paths;
  }, [workspace, fileQuery, tick, project]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!workspace || !selectedPath) { setEditorValue(""); return; }
      try {
        const content = await workspace.read(selectedPath);
        if (!cancelled) { setEditorValue(content); setDirty(false); }
      } catch { if (!cancelled) { setEditorValue(""); setDirty(false); } }
    }
    load();
    return () => { cancelled = true; };
  }, [workspace, selectedPath, tick]);

  async function saveFile() {
    if (!workspace || !selectedPath) return;
    const before = await workspace.read(selectedPath).catch(() => null);
    await workspace.write(selectedPath, editorValue);
    setDirty(false);
    persistWorkspace();
    setTick(t => t + 1);

    if (before !== editorValue) {
      const path = selectedPath;
      setChanges(prev => [{
        id: `manual-${Date.now().toString(36)}`,
        kind: before === null ? "create" : "update",
        path, before, after: editorValue,
        diff: unifiedDiff(before ?? "", editorValue, { fromFile: `a/${path}`, toFile: `b/${path}` }),
        at: Date.now(), author: "user", message: "Edição manual no Studio"
      }, ...prev]);
    }
  }

  async function createFile() {
    if (!workspace) return;
    const name = await dialog.prompt("Caminho do novo arquivo (ex.: src/novo.ts)");
    if (!name) return;
    try {
      await workspace.write(name, "");
      persistWorkspace();
      setTick(t => t + 1);
      setSelectedPath(name);
    } catch (error) { dialog.alert(error instanceof Error ? error.message : "Falha ao criar arquivo.", "error"); }
  }

  async function deleteFile(path: string) {
    if (!workspace) return;
    if (!(await dialog.confirm(`Remover ${path}?`, { danger: true }))) return;
    await workspace.remove(path);
    persistWorkspace();
    if (selectedPath === path) setSelectedPath(null);
    setTick(t => t + 1);
  }

  async function renameFile(path: string) {
    if (!workspace) return;
    const to = await dialog.prompt("Novo caminho", path);
    if (!to || to === path) return;
    try {
      await workspace.rename(path, to);
      persistWorkspace();
      if (selectedPath === path) setSelectedPath(to);
      setTick(t => t + 1);
    } catch (error) { dialog.alert(error instanceof Error ? error.message : "Falha ao renomear.", "error"); }
  }

  // --------------------------------------------------------------- agente

  async function makeBrain(): Promise<DevBrain | null> {
    if (!workspace) return null;
    // Liga o provedor de IA configurado como CodeAssistant para plano + correção validada.
    // Sem provedor disponível, `assistant` fica undefined -> aiAssisted=false, determinístico.
    const core = getAiCore();
    const providerReady = await core.listEngines()
      .then(list => list.find(item => item.id === core.getDefaultProviderId())?.available ?? false)
      .catch(() => false);
    const assistant = providerReady ? new FunctionCodeAssistant(async (promptText, systemPrompt) => {
      const result = await core.generate(promptText, {
        history: [{ role: "system", content: systemPrompt ?? "Retorne apenas o pedido. Não invente." }],
        maxTokens: CHAT_DEFAULT_MAX_TOKENS
      }, "auto");
      return result.text;
    }) : undefined;

    const brain = new DevBrain(workspace, commandRunner, { memory, assistant });
    brain.control.onChange(setAgentState);
    return brain;
  }

  async function runAgent() {
    if (!workspace || running) return;
    if (!goal.trim()) { dialog.alert("Descreva o objetivo do agente.", "warn"); return; }

    const brain = await makeBrain();
    if (!brain) return;
    brainRef.current = brain;
    setRunning(true);
    setReport(null);
    try {
      const result = await brain.run(goal.trim(), {
        authorizeTests,
        mode,
        cwd: workspace.root,
        memory
      });
      setReport(result);
      setChanges(prev => [...result.changes, ...prev]);
      persistWorkspace();
      setTick(t => t + 1);
    } finally {
      setRunning(false);
    }
  }

  // ---------------------------------------------------------------- testes

  async function runTests() {
    if (!workspace) return;
    setTestsBusy(true);
    try {
      const analysisNow = await new RepoAnalyzer(workspace).analyze();
      const runner = new TestRunner(commandRunner);
      const plans = runner.planTests(analysisNow, workspace.root);
      const summary = await runner.runAll(plans, { authorized: testsAuthorized });
      setTestSummary(summary);
    } finally { setTestsBusy(false); }
  }

  async function runDiagnostics() {
    if (!workspace) return;
    setDiagBusy(true);
    try {
      const analysisNow = await new RepoAnalyzer(workspace).analyze();
      setAnalysis(analysisNow);
      setMemorySize(await memory.size());
    } finally { setDiagBusy(false); }
  }

  // --------------------------------------------------------------- github

  async function gh(fn: () => Promise<void>) {
    setGhBusy(true); setGhError("");
    try { await fn(); } catch (error) {
      setGhError(error instanceof Error ? error.message : "Falha no GitHub.");
    } finally { setGhBusy(false); }
  }

  async function ghListRepos() {
    await gh(async () => { setRepos(await connector.listRepositories()); });
  }

  async function ghPrepareCommit() {
    if (!workspace || !project) return;
    await gh(async () => {
      const analysisNow = await new RepoAnalyzer(workspace).analyze();
      void analysisNow;
      const local = workspace.toJSON();
      // Envia todos os arquivos locais; nada é removido no remoto
      // (`base_tree` preserva o que não for listado).
      const changes = Object.entries(local).map(([path, content]) => ({ path, after: content }));
      const commit = await connector.prepareCommit({
        owner: ghOwner, repo: ghRepo, branch: ghBranch,
        message: ghMessage, changes
      });
      setPrepared(commit);
      setPreparedSource("local");
      setGhAuthorized(false);
      setPushResult("");
    });
  }

  async function ghPush() {
    if (!prepared) return;
    if (!ghAuthorized) { setGhError("Marque a autorização explícita antes de enviar."); return; }
    await gh(async () => {
      const result = await connector.push(prepared, { authorized: true });
      setPushResult(`Commit enviado: ${result.sha}`);
      if (preparedSource === "github-file") {
        const pushed = prepared.files[0];
        setRemoteFile(prev => prev && pushed && prev.path === pushed.path
          ? applyPushedRemoteFile(prev, pushed.content)
          : prev);
      }
      setPrepared(null);
      setPreparedSource("local");
      setGhAuthorized(false);
    });
  }

  async function ghLoadTree() {
    if (!ghOwner || !ghRepo) return;
    await gh(async () => {
      const tree = await connector.listTree(ghOwner, ghRepo, ghBranch);
      setRemoteTree(tree);
      const total = tree.filter(item => item.type === "blob").length;
      setPushResult(`${total} arquivo(s) na branch ${ghBranch}.`);
    });
  }

  async function ghOpenRemoteFile(path: string) {
    if (hasRemoteChanges(remoteFile)) {
      const discard = await dialog.confirm(
        `Descartar as alterações não enviadas de ${remoteFile?.path}?`,
        { danger: true }
      );
      if (!discard) return;
    }
    await gh(async () => {
      const content = await connector.readFile(ghOwner, ghRepo, path, ghBranch);
      setRemoteFile({ path, original: content, content });
      setPrepared(null);
      setPreparedSource("local");
      setGhAuthorized(false);
      setPushResult("");
    });
  }

  async function ghSaveRemoteFile() {
    if (!remoteFile || !hasRemoteChanges(remoteFile)) return;
    await gh(async () => {
      const commit = await connector.prepareCommit({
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

  async function ghCreateBranch() {
    await gh(async () => {
      const name = `nexora-${Date.now().toString(36)}`;
      const result = await connector.createBranch(ghOwner, ghRepo, ghBranch, name);
      setGhBranch(result.branch);
      setPushResult(`Branch criada: ${result.branch}`);
    });
  }

  async function ghImportRepo() {
    if (!workspace) return;
    await gh(async () => {
      const result = await connector.importInto(workspace, ghOwner, ghRepo, ghBranch);
      persistWorkspace();
      setTick(t => t + 1);
      setPushResult(`Importados ${result.imported} arquivo(s); ${result.skipped} ignorado(s).`);
    });
  }

  // ------------------------------------------------------------------ chat

  async function sendChat() {
    const text = chatInput.trim();
    if (!text || chatBusy) return;
    chatAbortRef.current?.abort();
    const controller = new AbortController();
    chatAbortRef.current = controller;

    setChatBusy(true); setChatError("");
    setChatMessages(prev => [...prev, { role: "user", content: text }]);
    setChatInput("");
    try {
      // Contexto mínimo = mais rápido. Não despeja a árvore inteira.
      const files = workspace ? workspace.paths().slice(0, 25).join("\n") : "";
      const context = files ? `\n\nArquivos do projeto (parcial):\n${files}` : "";
      const result = await generateWithAi(text + context, {
        history: [
          { role: "system", content: CODING_SYSTEM_PROMPT },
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

  // ----------------------------------------------------------------- render

  return (
    <div className="studio">
      <div className="studio-tabs" role="tablist">
        {TABS.map(item => {
          const Icon = item.icon;
          return (
            <button key={item.id} role="tab" aria-selected={tab === item.id}
              className={`studio-tab ${tab === item.id ? "active" : ""}`}
              onClick={() => setTab(item.id)}>
              <Icon size={14} /> {item.label}
            </button>
          );
        })}
      </div>

      {tab === "projects" && (
        <ProjectsPanel
          projects={projects}
          onCreate={async () => { const name = await dialog.prompt("Nome do projeto"); if (name) { const p = createProject(name); refreshProjects(); openProject(p.id); } }}
          onOpen={openProject}
          onDelete={async id => { if (await dialog.confirm("Apagar projeto local?", { danger: true })) { deleteProject(id); refreshProjects(); if (projectId === id) { setProjectId(null); } } }}
          onDuplicate={id => { duplicateProject(id); refreshProjects(); }}
          onExport={id => { const p = getProject(id); if (p) downloadJson(`${p.name}.nexora.json`, exportProject(p)); }}
          onImport={async file => { try { const p = importProject(await file.text()); refreshProjects(); openProject(p.id); } catch (e) { dialog.alert(e instanceof Error ? e.message : "Backup inválido.", "error"); } }}
        />
      )}

      {tab === "files" && (
        <div className="studio-grid">
          <div className="panel file-panel">
            <div className="panel-head">
              <b>Explorador de arquivos</b>
              <div className="row">
                <button onClick={createFile} title="Novo arquivo"><Plus size={14} /></button>
                <button onClick={() => setTick(t => t + 1)} title="Atualizar"><RefreshCw size={14} /></button>
              </div>
            </div>
            {project ? <small className="muted">{project.name} · {fileList.length} arquivo(s)</small> : <small className="muted">Abra um projeto.</small>}
            <div className="search-box"><Search size={13} /><input value={fileQuery} onChange={e => setFileQuery(e.target.value)} placeholder="Filtrar arquivos" /></div>
            <div className="file-list">
              {fileList.map(path => (
                <div key={path} className={`file-row ${selectedPath === path ? "active" : ""}`}>
                  <button className="file-name" onClick={() => setSelectedPath(path)}>{path}</button>
                  <button title="Renomear" onClick={() => renameFile(path)}><ChevronRight size={12} /></button>
                  <button title="Remover" onClick={() => deleteFile(path)}><Trash2 size={12} /></button>
                </div>
              ))}
              {fileList.length === 0 && <p className="muted small">Nenhum arquivo.</p>}
            </div>
          </div>

          <div className="panel editor-panel">
            <div className="panel-head">
              <b>{selectedPath ?? "Nenhum arquivo selecionado"}</b>
              <button className="primary small" disabled={!selectedPath || !dirty} onClick={saveFile}><Save size={13} /> Salvar</button>
            </div>
            <textarea
              className="code-editor"
              spellCheck={false}
              value={editorValue}
              disabled={!selectedPath}
              onChange={e => { setEditorValue(e.target.value); setDirty(true); }}
              placeholder="Selecione um arquivo para editar."
            />
          </div>
        </div>
      )}

      {tab === "agent" && (
        <div className="panel">
          <div className="panel-head"><b>Controle de execução do agente</b><Circle size={12} className={agentState === "running" ? "dot-running" : "dot-idle"} /></div>
          <p className="muted small">
            DevBrain analisa, planeja, modifica, executa testes autorizados, corrige e repete.
            <b> Nada é enviado ao GitHub.</b> Estado: <code>{agentState}</code>
          </p>
          <textarea className="input" rows={3} value={goal} onChange={e => setGoal(e.target.value)}
            placeholder="Objetivo, ex.: corrigir erros de TypeScript e rodar os testes" />
          <div className="row wrap">
            <label className="check"><input type="checkbox" checked={authorizeTests} onChange={e => setAuthorizeTests(e.target.checked)} />
              Autorizo executar testes e builds permitidos</label>
            <select value={mode} onChange={e => setMode(e.target.value as "apply" | "propose" | "dry-run")}>
              <option value="apply">Aplicar alterações</option>
              <option value="propose">Apenas propor (diff)</option>
              <option value="dry-run">Simular (dry-run)</option>
            </select>
          </div>
          <div className="row">
            <button className="primary" disabled={running || !project} onClick={runAgent}><Play size={14} /> Iniciar</button>
            <button disabled={!running} onClick={() => brainRef.current?.control.pause()}><Pause size={14} /> Pausar</button>
            <button disabled={!running || agentState !== "paused"} onClick={() => brainRef.current?.control.resume()}><Play size={14} /> Retomar</button>
            <button disabled={!running} onClick={() => brainRef.current?.control.stop()}><Square size={14} /> Parar</button>
          </div>

          {report && <ReportView report={report} />}
        </div>
      )}

      {tab === "linux" && (
        <div className="panel">
          <LinuxTerminal
            project={project}
            onFilesPulled={async (files) => {
              if (!project) return;
              updateProject(project.id, { files });
              setProjects(listProjects());
              setTick(t => t + 1);
            }}
          />
        </div>
      )}

      {tab === "tests" && (
        <div className="panel">
          <div className="panel-head"><b>Painel de testes</b><button className="primary small" disabled={testsBusy || !project || !testsAuthorized} onClick={runTests}>Executar autorizado</button></div>
          <label className="check"><input type="checkbox" checked={testsAuthorized} onChange={e => setTestsAuthorized(e.target.checked)} />
            Autorizo executar os comandos de teste detectados</label>
          <label className="field">Nexora Dev Core local (opcional, executor de comandos)
            <input value={bridgeUrl} placeholder="http://127.0.0.1:9932"
              onChange={e => { setBridgeUrl(e.target.value); localStorage.setItem("nexora.devcore.url", e.target.value); }} />
          </label>
          <p className="muted small">
            Por padrão os comandos rodam no <b>Terminal Linux embutido</b> (sandbox). Se quiser usar seu
            computador, informe um Nexora Dev Core local abaixo. Sem executor disponível, nada é simulado.
          </p>
          {testSummary ? <TestsView summary={testSummary} /> : <p className="muted small">Nenhuma execução ainda.</p>}
        </div>
      )}

      {tab === "changes" && (
        <div className="panel">
          <div className="panel-head"><b>Histórico de alterações</b><span className="muted small">{changes.length} registro(s)</span></div>
          {changes.length === 0 && <p className="muted small">Nenhuma alteração registrada. Nada foi enviado ao GitHub.</p>}
          {changes.map(change => (
            <div key={change.id} className="change-row">
              <div className="change-head">
                <code>{change.kind}</code> <b>{change.path}</b>
                <button className="small" onClick={() => { setPreviewChange(change); setTab("preview"); }}>Ver diff</button>
                <button className="small" onClick={async () => { if (workspace && change.before !== null) { await workspace.write(change.path, change.before); persistWorkspace(); setTick(t => t + 1); } }}>Desfazer</button>
              </div>
              <small className="muted">{new Date(change.at).toLocaleString("pt-BR")} · {change.author}{change.message ? ` · ${change.message}` : ""}</small>
            </div>
          ))}
        </div>
      )}

      {tab === "preview" && (
        <div className="panel">
          <div className="panel-head"><b>Prévia de alterações</b></div>
          {previewChange ? (
            <>
              <p className="muted small">{previewChange.kind} · {previewChange.path}</p>
              <pre className="diff-view">{previewChange.diff || "(sem diff)"}</pre>
            </>
          ) : prepared ? (
            <pre className="diff-view">{prepared.diff}</pre>
          ) : <p className="muted small">Selecione uma alteração no histórico ou prepare um commit no GitHub.</p>}
        </div>
      )}

      {tab === "diagnostic" && (
        <div className="panel">
          <div className="panel-head"><b>Relatórios de diagnóstico</b><button className="primary small" disabled={diagBusy || !project} onClick={runDiagnostics}>Gerar</button></div>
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

      {tab === "github" && (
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
            <button disabled={ghBusy} onClick={ghListRepos}><FolderGit2 size={13} /> Listar repositórios</button>
            <button disabled={ghBusy || !ghOwner || !ghRepo} onClick={ghImportRepo}><Download size={13} /> Importar arquivos</button>
            <button disabled={ghBusy || !ghOwner || !ghRepo} onClick={ghCreateBranch}><GitBranch size={13} /> Criar branch</button>
          </div>

          {repos.length > 0 && (
            <div className="repo-list">
              {repos.map(r => (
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
              <button disabled={ghBusy || !ghOwner || !ghRepo || !ghBranch} onClick={ghLoadTree}><RefreshCw size={13} /> Carregar arquivos da branch</button>
              <div className="search-box"><Search size={13} /><input value={remoteQuery} onChange={e => setRemoteQuery(e.target.value)} placeholder="Filtrar arquivos do GitHub" /></div>
            </div>
            {remoteTree.length > 0 && (
              <div className="remote-file-list">
                {remoteFiles.map(entry => (
                  <div key={entry.path} className={`file-row ${remoteFile?.path === entry.path ? "active" : ""}`}>
                    <button className="file-name" onClick={() => void ghOpenRemoteFile(entry.path)}>{entry.path}</button>
                  </div>
                ))}
                {remoteFiles.length === 0 && <p className="muted small">Nenhum arquivo encontrado.</p>}
              </div>
            )}
            {remoteFile && (
              <div className="remote-editor">
                <div className="panel-head">
                  <b>{remoteFile.path}</b>
                  <span className="muted small">{hasRemoteChanges(remoteFile) ? "alterado · não enviado" : "sem alterações"}</span>
                  <button className="primary small" disabled={ghBusy || !hasRemoteChanges(remoteFile)} onClick={() => void ghSaveRemoteFile()}>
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
            <button disabled={ghBusy || !project || !ghOwner || !ghRepo || !ghMessage.trim()} onClick={ghPrepareCommit}>
              <GitCommit size={13} /> Preparar commit (prévia, sem enviar)
            </button>
            {prepared && <button onClick={() => { setPreviewChange(null); setTab("preview"); }}><GitCommit size={13} /> Ver diff</button>}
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
              <button className="danger" disabled={!ghAuthorized || ghBusy} onClick={ghPush}>Enviar commit autorizado</button>
            </div>
          )}

          {ghError && <div className="chat-error" role="alert"><b>GitHub</b><span>{ghError}</span></div>}
          {pushResult && <p className="ok-note">{pushResult}</p>}
        </div>
      )}

      {tab === "chat" && (
        <div className="panel chat-panel">
          <div className="panel-head"><b>Chat especializado em programação</b><small className="muted">provedor configurado; sem provedor, erro honesto</small></div>
          <div className="dev-chat">
            {chatMessages.length === 0 && <p className="muted small">Pergunte sobre código, erros, testes ou arquitetura. Os arquivos do projeto são usados como contexto.</p>}
            {chatMessages.map((m, i) => <div key={i} className={`message-row ${m.role}`}><div className="message-bubble"><div className="message-text">{m.content}</div></div></div>)}
          </div>
          {chatError && <div className="chat-error" role="alert"><b>Provedor de IA indisponível</b><span>{chatError}</span></div>}
          <form className="composer" onSubmit={e => { e.preventDefault(); void sendChat(); }}>
            <textarea value={chatInput} onChange={e => setChatInput(e.target.value)} rows={2} placeholder="Explique o erro, peça uma correção, um teste..." disabled={chatBusy} />
            <div className="composer-bottom"><span>{chatBusy ? "Processando..." : "NEXORA DEV"}</span>
              <button type="submit" disabled={!chatInput.trim() || chatBusy}><Bot size={16} /></button></div>
          </form>
        </div>
      )}
    </div>
  );
}

// -------------------------------------------------------------- subviews

function ProjectsPanel(props: {
  projects: Project[];
  onCreate: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
  onExport: (id: string) => void;
  onImport: (file: File) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <div className="panel">
      <div className="panel-head"><b>Gerenciador de projetos</b><button className="primary small" onClick={props.onCreate}><Plus size={13} /> Novo projeto</button></div>
      <p className="muted small">Projetos locais guardados no dispositivo. Nada é enviado ao GitHub automaticamente.</p>
      <div className="row"><button className="small" onClick={() => fileRef.current?.click()}><Upload size={13} /> Importar backup</button>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) props.onImport(f); }} /></div>
      <div className="project-list">
        {props.projects.length === 0 && <p className="muted small">Nenhum projeto. Crie um.</p>}
        {props.projects.map(p => (
          <div key={p.id} className="project-row">
            <button className="project-name" onClick={() => props.onOpen(p.id)}>
              <b>{p.name}</b><small>{Object.keys(p.files).length} arquivo(s) · {new Date(p.updatedAt).toLocaleDateString("pt-BR")}</small>
            </button>
            <button className="small" title="Abrir"><ChevronDown size={13} /></button>
            <button className="small" title="Duplicar" onClick={() => props.onDuplicate(p.id)}><Plus size={13} /></button>
            <button className="small" title="Exportar backup" onClick={() => props.onExport(p.id)}><Download size={13} /></button>
            <button className="small" title="Apagar" onClick={() => props.onDelete(p.id)}><Trash2 size={13} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

function Stat(props: { label: string; value: string }) {
  return <div className="stat"><span>{props.label}</span><b>{props.value}</b></div>;
}

function TestsView(props: { summary: TestRunSummary }) {
  const { summary } = props;
  return (
    <div>
      <p className={summary.status === "ok" ? "ok-note" : "warn-note"}>
        status: {summary.status} · {summary.passed} ok · {summary.failed} falha(s) · {summary.total} total · {summary.durationMs}ms
      </p>
      {summary.results.map((r, i) => (
        <div key={i} className="test-row">
          <div><code>{r.plan.command}</code> <small className="muted">({r.result.status}{r.result.exitCode !== null ? ` exit ${r.result.exitCode}` : ""})</small>
            {r.result.reason && <small className="muted"> · {r.result.reason}</small>}</div>
          {r.errors.length > 0 && <ul>{r.errors.slice(0, 6).map((e, j) => <li key={j}>{e.kind}: {e.message}</li>)}</ul>}
          {(r.result.stdout || r.result.stderr) && <pre className="diff-view">{(r.result.stdout + "\n" + r.result.stderr).trim().slice(-1500)}</pre>}
        </div>
      ))}
    </div>
  );
}

function ReportView(props: { report: DevReport }) {
  const { report } = props;
  return (
    <div className="report">
      <h4>Relatório final</h4>
      <p><b>status:</b> {report.status} · <b>iterações:</b> {report.iterations} · <b>{report.durationMs}ms</b> ·
        <b> IA:</b> {report.aiAssisted ? "sim" : "não (determinístico)"} · <b>GitHub enviado:</b> {String(report.githubPushed)}</p>
      <p className="muted small">Objetivo: {report.goal}</p>
      {report.plan && <><h4>Plano</h4><p className="muted small">{report.plan.summary}</p>
        <ol>{report.plan.steps.map(s => <li key={s.id}>{s.title}</li>)}</ol></>}
      <h4>Passos ({report.steps.length})</h4>
      <div className="steps">{report.steps.map((s, i) => <div key={i}><code>{s.phase}</code> {s.message}</div>)}</div>
      <h4>Alterações ({report.changes.length})</h4>
      {report.changes.map(c => <div key={c.id}><code>{c.kind}</code> {c.path}{c.message ? ` · ${c.message}` : ""}</div>)}
      <h4>Testes ({report.tests.length})</h4>
      {report.tests.map((t, i) => <div key={i}>{t.status} · {t.passed}/{t.total} · {t.durationMs}ms</div>)}
      {report.needsHuman.length > 0 && <><h4>Requer decisão humana</h4><ul>{report.needsHuman.map((n, i) => <li key={i}>{n}</li>)}</ul></>}
      {report.notes.length > 0 && <><h4>Notas</h4><ul>{report.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></>}
    </div>
  );
}

function downloadJson(filename: string, content: string): void {
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

void nexoraRuntime;
void unifiedDiff;
