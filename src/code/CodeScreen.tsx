import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  Bot, Check, FileText, FolderSync, GitPullRequest, Play, RefreshCw, RotateCcw,
  Save, Shield, Sparkles, Square, UploadCloud, X, Zap
} from "lucide-react";

import { CODE_MAX_PRESET, codeSession, type CodeSessionState } from "./codeSession.ts";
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

  // Workspace compartilhado entre a aba mobile e o painel lateral desktop.
  const [files, setFiles] = useState<Record<string, string>>(state.baseFiles);
  const [selectedFile, setSelectedFile] = useState("");
  const [editorValue, setEditorValue] = useState("");
  const [editorNote, setEditorNote] = useState("");

  useEffect(() => {
    setGoal(state.goal);
  }, [state.goal]);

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
    try {
      await codeSession.run(goal);
    } catch (error) {
      setImportMsg(error instanceof Error ? error.message : "Falha ao executar.");
    } finally {
      setBusy("");
    }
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
  const running = state.status === "running" || state.status === "awaiting-approval";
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

              {state.pending && (
                <div className="approval-card">
                  <div className="panel-head">
                    <b> Aprovar alteração</b>
                    <code>{state.pending.path}</code>
                  </div>
                  <pre className="diff-view">{state.pending.diff || "(sem diferença)"}</pre>
                  <div className="row">
                    <button className="primary small" onClick={() => codeSession.resolveApproval(true)}><Check size={12} /> Aprovar</button>
                    <button className="danger small" onClick={() => codeSession.resolveApproval(false)}><X size={12} /> Rejeitar</button>
                  </div>
                </div>
              )}

              <div className="mission-log code-log">
                {state.events.length === 0 && (
                  <p className="muted small">
                    Descreva o objetivo abaixo. A equipe planeja, escreve, testa e revisa -
                    os passos aparecem aqui em tempo real.
                  </p>
                )}
                {state.events.map((event, index) => (
                  <div key={index} className={`mission-line ${event.type}`}>
                    <span className="mission-step">{event.taskId ? event.taskId : "·"}</span>
                    <span>{event.text}</span>
                  </div>
                ))}
              </div>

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
            <textarea
              className="input"
              rows={2}
              value={goal}
              onChange={event => setGoal(event.target.value)}
              placeholder="O que a NEXORA deve fazer? Ex.: crie um jogo de xadrez completo em /workspace"
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void run();
                }
              }}
            />
            <div className="row">
              <button className="primary small" onClick={() => void run()} disabled={running || !goal.trim()}>
                <Sparkles size={12} /> {running ? "Equipe trabalhando..." : "Executar Code máximo"}
              </button>
              <span className="muted small">Enter envia · Shift+Enter quebra linha</span>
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
