import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowUp, Bot, Check, Cpu, FileText, FolderSync, GitPullRequest, Play, Plus,
  RefreshCw, RotateCcw, Save, Shield, Sparkles, Square, TerminalSquare, UploadCloud, X, Zap
} from "lucide-react";

import { CODE_MAX_PRESET, codeSession, type CodeSessionState } from "./codeSession.ts";
import { buildCodeFeed, type CodeFeedItem } from "./codeFeed.ts";
import { linuxVm } from "../studio/linuxVm.ts";
import { getModelForProvider } from "../ai/aiSettings.ts";
import { useAiSettings } from "../ai/useAiSettings.ts";
import { listProjects } from "../studio/projects.ts";
import { formatAuditTime, loadAudit } from "../runtime/auditLog.ts";

type Tab = "agent" | "files" | "tests" | "delivery";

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
  const state = useCodeSession();
  const { settings } = useAiSettings();
  const projects = useMemo(() => listProjects(), []);

  const [tab, setTab] = useState<Tab>("agent");
  const [goal, setGoal] = useState(state.goal);
  const [repoUrl, setRepoUrl] = useState("");
  const [importMsg, setImportMsg] = useState("");
  const [busy, setBusy] = useState("");
  const [attachments, setAttachments] = useState<Array<{ name: string; content: string }>>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Workspace compartilhado entre a aba mobile e o painel lateral desktop.
  const [files, setFiles] = useState<Record<string, string>>(state.baseFiles);
  const [selectedFile, setSelectedFile] = useState("");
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

  async function importRepo() {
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
    setTab("agent");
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
      setTab("tests");
    } finally {
      setBusy("");
    }
  }

  async function publish() {
    setBusy("publish");
    try {
      await codeSession.publish();
      setTab("delivery");
    } catch { /* mensagem já vai para o estado */ } finally {
      setBusy("");
    }
  }

  const steps = state.events.filter(event => event.type === "action").length;
  const elapsed = running && state.startedAt > 0
    ? Math.max(0, Math.floor((now - state.startedAt) / 1000))
    : 0;
  const feed = useMemo(() => buildCodeFeed(state.events, state.goal), [state.events, state.goal]);
  const audit = useMemo(() => loadAudit().slice(0, 5), [state.updatedAt]);

  const workspace = (
    <div className="code-workspace">
      <div className="panel-head">
        <b>Workspace</b>
        <div className="row">
          <button className="small" onClick={() => void refreshFiles()} disabled={busy === "files"}>
            <RefreshCw size={12} /> {busy === "files" ? "..." : "Atualizar"}
          </button>
          <button className="small" onClick={() => void saveFile()} disabled={!selectedFile || busy === "save"}>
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
            className="lab-code code-editor-area"
            value={editorValue}
            onChange={event => { setEditorValue(event.target.value); setEditorNote(""); }}
            spellCheck={false}
            aria-label={`Editar ${selectedFile}`}
          />
          {editorNote && <p className="muted small">{editorNote}</p>}
        </>
      )}
    </div>
  );

  return (
    <div className="code-screen">
      <div className="terminal-hero">
        <div>
          <h2>Code <span>· máximo</span></h2>
          <p>
            O nível máximo de programação da NEXORA: equipe completa, editor, importação de
            repositórios, testes e revisão. Você dá o objetivo, ela programa e abre o PR.
          </p>
        </div>
        <div className="terminal-badges">
          <span className={`badge ${running ? "live" : ""}`}><i /> {STATUS_LABEL[state.status]}</span>
          <span className="badge"><Zap size={12} /> até {CODE_MAX_PRESET.maxTasks} tarefas</span>
          <span className="badge"><Shield size={12} /> sandbox</span>
        </div>
      </div>

      {/* barra de sessão */}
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
          <details className="role-models">
            <summary className="small" style={{ cursor: "pointer" }}>Modelos por papel</summary>
            <div className="role-models-body">
              <label className="field">Planejar e revisar
                <input
                  value={state.plannerModel}
                  onChange={event => codeSession.setRoleModels({ plannerModel: event.target.value })}
                  placeholder={getModelForProvider(settings)}
                  spellCheck={false}
                />
              </label>
              <label className="field">Escrever código
                <input
                  value={state.coderModel}
                  onChange={event => codeSession.setRoleModels({ coderModel: event.target.value })}
                  placeholder={getModelForProvider(settings)}
                  spellCheck={false}
                />
              </label>
              <p className="muted small">Vazio = modelo padrão do provedor. Use ids do catálogo (ex.: github-copilot/claude-sonnet-4.5).</p>
            </div>
          </details>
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
        <div className="code-main panel">
          <div className="code-tabs">
            <button className={`code-tab ${tab === "agent" ? "active" : ""}`} onClick={() => setTab("agent")}>Agente</button>
            <button className={`code-tab files-tab ${tab === "files" ? "active" : ""}`} onClick={() => setTab("files")}>Arquivos</button>
            <button className={`code-tab ${tab === "tests" ? "active" : ""}`} onClick={() => setTab("tests")}>Testes</button>
            <button className={`code-tab ${tab === "delivery" ? "active" : ""}`} onClick={() => setTab("delivery")}>Entrega</button>
          </div>

          <div className="code-source row">
            <input
              className="input inline"
              value={repoUrl}
              onChange={event => setRepoUrl(event.target.value)}
              placeholder="owner/repo ou URL do GitHub"
            />
            <button className="small" onClick={() => void importRepo()} disabled={busy === "import" || !repoUrl.trim()}>
              <FolderSync size={12} /> {busy === "import" ? "Importando..." : "Importar"}
            </button>
            <label className="muted small">
              projeto
              <select
                onChange={event => {
                  const project = projects.find(item => item.id === event.target.value);
                  if (project) {
                    codeSession.setRepo(null, project.files);
                    setFiles(project.files);
                    setSelectedFile("");
                  }
                }}
                defaultValue=""
              >
                <option value="" disabled>escolher…</option>
                {projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          </div>
          {importMsg && <p className="muted small">{importMsg}</p>}

          {tab === "agent" && (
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

          {tab === "files" && workspace}

          {tab === "tests" && (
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

          {tab === "delivery" && (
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

              {audit.length > 0 && (
                <>
                  <div className="panel-head"><b>Auditoria recente</b></div>
                  <div className="activity-feed">
                    {audit.map((entry, index) => (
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

          {/* composer */}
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

        <div className="code-side panel">
          {workspace}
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
