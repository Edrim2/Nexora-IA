import { useEffect, useMemo, useState } from "react";
import { HardDrive, RefreshCw, FolderSync, Bot, Shield, Play, Wand2 } from "lucide-react";

import { LinuxTerminal } from "../studio/LinuxTerminal.tsx";
import { listProjects, type Project } from "../studio/projects.ts";
import { nexoraRuntime } from "../runtime/Runtime.ts";
import { getAiCore, getModelForProvider, generateWithAi } from "../ai/aiSettings.ts";
import { useAiSettings } from "../ai/useAiSettings.ts";
import { linuxVm } from "../studio/linuxVm.ts";
import { GitHubConnector, MemoryWorkspace } from "../devintelligence/index.ts";
import { GitBranch } from "lucide-react";

interface ActivityItem {
  title: string;
  detail: string;
  tone?: "ok" | "warn";
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export default function TerminalScreen() {
  const [projects, setProjects] = useState<Project[]>(() => listProjects());
  const [projectId, setProjectId] = useState<string>("");
  const [runtimeLabel, setRuntimeLabel] = useState("verificando...");
  const [providerLabel, setProviderLabel] = useState("verificando...");
  const [command, setCommand] = useState("");
  const [commandOut, setCommandOut] = useState("");
  const [commandBusy, setCommandBusy] = useState(false);
  const [aiGoal, setAiGoal] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [autoMode, setAutoMode] = useState(false);
  const [autoRunning, setAutoRunning] = useState(false);
  const [repoUrl, setRepoUrl] = useState("");
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoMsg, setRepoMsg] = useState("");
  const { settings } = useAiSettings();

  useEffect(() => {
    setProjects(listProjects());
  }, []);

  useEffect(() => {
    if (!projectId && projects.length > 0) setProjectId(projects[0].id);
  }, [projectId, projects]);

  const project = useMemo(
    () => projects.find(item => item.id === projectId) ?? projects[0] ?? null,
    [projects, projectId]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await nexoraRuntime.initialize();
        if (!active) return;
        setRuntimeLabel(status.state === "ready" ? "Runtime pronto" : (status.error ?? "Runtime indisponível"));
      } catch (error) {
        if (active) setRuntimeLabel(error instanceof Error ? error.message : "Runtime indisponível");
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const core = getAiCore();
        const engines = await core.listEngines();
        const current = engines.find(engine => engine.id === settings.provider) ?? engines[0];
        if (!active) return;
        const model = getModelForProvider(settings);
        setProviderLabel(current
          ? `${current.label} · ${model}${current.available ? "" : " (não configurado)"}`
          : `Provedor: ${settings.provider}`);
      } catch {
        if (active) setProviderLabel(`Provedor: ${settings.provider}`);
      }
    })();
    return () => { active = false; };
  }, [settings]);

  const activity: ActivityItem[] = [
    {
      title: "Terminal isolado da IA",
      detail: "Este terminal Linux roda em uma VM própria (WebAssembly). Você pode inspecionar arquivos e comandos em tempo real sem bloquear o chat ou o agente.",
      tone: "ok"
    },
    {
      title: "Projeto ativo",
      detail: project
        ? `${project.name} · ${Object.keys(project.files).length} arquivo(s) · atualizado ${formatTime(project.updatedAt)}`
        : "Nenhum projeto no Studio ainda. Crie um projeto no Studio para sincronizar aqui.",
      tone: project ? "ok" : "warn"
    },
    {
      title: "IA configurada",
      detail: providerLabel,
      tone: "ok"
    },
    {
      title: "Runtime",
      detail: runtimeLabel,
      tone: "ok"
    }
  ];

  function refreshProjects() {
    const next = listProjects();
    setProjects(next);
    if (!next.find(item => item.id === projectId)) setProjectId(next[0]?.id ?? "");
  }

  async function runTerminalCommand(cmd = command): Promise<string> {
    const clean = cmd.trim();
    if (!clean || commandBusy) return "";
    setCommandBusy(true);
    setCommandOut(prev => (prev ? prev + "\n\n" : "") + `$ ${clean}\n`);
    try {
      const out = await linuxVm.runCommand(clean, { timeoutMs: 120000 });
      const shown = out || "(sem saída)";
      setCommandOut(prev => prev + shown);
      return shown;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const shown = `[erro] ${msg}`;
      setCommandOut(prev => prev + shown);
      return shown;
    } finally {
      setCommandBusy(false);
    }
  }

  async function askAiForCommand(contextOutput?: string): Promise<string | null> {
    const goal = aiGoal.trim();
    if (!goal || aiBusy) return null;
    setAiBusy(true);
    setAiError("");
    try {
      const prompt = contextOutput
        ? `Objetivo: ${goal}\n\nÚltima saída do terminal:\n${contextOutput.slice(-4000)}\n\nResponda com o PRÓXIMO comando shell necessário. Se o objetivo já foi concluído, responda exatamente: DONE`
        : `Objetivo: ${goal}\n\nResponda com o primeiro comando shell necessário.`;
      const result = await generateWithAi(prompt, {
        maxTokens: 300,
        temperature: 0.2,
        systemPrompt:
          "Você é um assistente de terminal Linux dentro do NEXORA. " +
          "Responda SOMENTE com um único comando shell seguro para executar no Linux. " +
          "Sem explicação, sem markdown, sem crases. " +
          "Se a tarefa precisar de vários passos, prefira um passo por vez. " +
          "Prefira comandos compatíveis com BusyBox. " +
          "Pode usar ls, cat, mkdir, cp, mv, echo, printf, sed, grep, find, pwd, touch, rm de arquivos específicos. " +
          "Não use sudo. Não apague raiz. Não use rm -rf /. " +
          "Quando terminar, responda exatamente DONE."
      });
      const cmd = result.text.trim().split("\n")[0]?.trim().replace(/^`+|`+$/g, "") ?? "";
      if (!cmd) throw new Error("A IA não retornou um comando.");
      if (cmd.toUpperCase() === "DONE") return "DONE";
      setCommand(cmd);
      return cmd;
    } catch (error) {
      setAiError(error instanceof Error ? error.message : "Falha ao gerar comando.");
      return null;
    } finally {
      setAiBusy(false);
    }
  }

  async function runAiAuto() {
    if (autoRunning || !aiGoal.trim()) return;
    setAutoRunning(true);
    setAiError("");
    try {
      let lastOutput = "";
      const maxSteps = settings.terminalAutonomy ? 20 : 8;
      for (let step = 0; step < maxSteps; step++) {
        if (!settings.terminalAutonomy && !autoMode && step > 0) break;
        const cmd = await askAiForCommand(lastOutput || undefined);
        if (!cmd) break;
        if (cmd === "DONE") {
          setCommandOut(prev => prev + "\n\n[IA] Objetivo concluído.");
          break;
        }
        lastOutput = await runTerminalCommand(cmd);
        if (!settings.terminalAutonomy && !autoMode) break;
      }
    } finally {
      setAutoRunning(false);
    }
  }

  async function importRepoToTerminal() {
    const raw = repoUrl.trim();
    if (!raw || repoBusy) return;
    const m = raw.match(/github\.com\/([^/]+)\/([^/#?]+)/i) || raw.match(/^([^/\s]+)\/([^/\s]+)$/);
    if (!m) { setRepoMsg("Use owner/repo ou URL do GitHub."); return; }
    const owner = m[1];
    const repo = m[2].replace(/\.git$/i, "");
    setRepoBusy(true);
    setRepoMsg("Importando repositório...");
    try {
      const connector = new GitHubConnector({ tokenProvider: () => null });
      const ws = new MemoryWorkspace(`${owner}/${repo}`);
      const result = await connector.importInto(ws, owner, repo, undefined, 200);
      await linuxVm.boot();
      await linuxVm.pushProjectToVm(ws.toJSON());
      setRepoMsg(`Repositório importado: ${result.imported} arquivo(s) no /workspace (${result.skipped} ignorado(s)).`);
      setCommandOut(prev => (prev ? prev + "\n\n" : "") + `[github] ${owner}/${repo} importado para /workspace (${result.imported} arquivos)`);
    } catch (error) {
      setRepoMsg(error instanceof Error ? error.message : "Falha ao importar repositório.");
    } finally {
      setRepoBusy(false);
    }
  }

  return (
    <div className="terminal-screen">
      <div className="terminal-hero">
        <div>
          <h2>Terminal <span>NEXORA</span></h2>
          <p>
            Terminal Linux embutido para acompanhar e automatizar seu projeto em tempo real.
            O workspace da IA continua rodando normalmente — você só observa, testa e executa comandos quando quiser.
          </p>
        </div>
        <div className="terminal-badges">
          <span className="badge live"><i /> tempo real</span>
          <span className="badge"><HardDrive size={12} /> Linux VM</span>
          <span className="badge"><Shield size={12} /> isolado</span>
        </div>
      </div>

      <div className="terminal-layout">
        <div className="terminal-main panel">
          <div className="panel-head">
            <b>Shell Linux</b>
            <div className="row">
              <label className="muted small" htmlFor="terminal-project">Projeto</label>
              <select
                id="terminal-project"
                value={project?.id ?? ""}
                onChange={e => setProjectId(e.target.value)}
              >
                {projects.length === 0 && <option value="">Sem projetos</option>}
                {projects.map(item => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
              <button className="small" onClick={refreshProjects} title="Atualizar lista de projetos">
                <RefreshCw size={12} /> Atualizar
              </button>
            </div>
          </div>

          <LinuxTerminal project={project} />
        </div>

        <div className="terminal-side">
          <div className="panel">
            <div className="panel-head">
              <b>IA no terminal</b>
              <Bot size={14} color="#7cf7d4" />
            </div>
            <label className="field">Peça um comando para a IA
              <input
                value={aiGoal}
                onChange={e => setAiGoal(e.target.value)}
                placeholder="Ex.: listar arquivos do workspace / criar pasta src / mostrar README"
              />
            </label>
            <div className="row">
              <button className="small" onClick={() => void askAiForCommand()} disabled={aiBusy || !aiGoal.trim() || autoRunning}>
                <Wand2 size={12} /> {aiBusy ? "Gerando..." : "Gerar comando"}
              </button>
              <button className="small" onClick={() => void runAiAuto()} disabled={aiBusy || commandBusy || autoRunning || !aiGoal.trim()}>
                <Bot size={12} /> {autoRunning ? "Executando..." : "Executar 1 passo"}
              </button>
              <label className="check" style={{ marginLeft: 4 }}>
                <input type="checkbox" checked={autoMode} onChange={e => setAutoMode(e.target.checked)} />
                auto (até 8 passos)
              </label>
            </div>
            <label className="field">Comando
              <input
                value={command}
                onChange={e => setCommand(e.target.value)}
                placeholder="comando shell"
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void runTerminalCommand(); } }}
              />
            </label>
            <div className="row">
              <button className="primary small" onClick={() => void runTerminalCommand()} disabled={commandBusy || !command.trim()}>
                <Play size={12} /> {commandBusy ? "Executando..." : "Executar"}
              </button>
            </div>
            {aiError && <div className="chat-error" role="alert"><b>Erro</b><span>{aiError}</span></div>}
            <pre className="diff-view" style={{ maxHeight: 180, minHeight: 72 }}>{commandOut || "Saída do comando aparecerá aqui."}</pre>
            <p className="muted small">A IA sugere comandos e pode executar passo a passo (com saída real do terminal). Marque "auto" para ela continuar até 8 passos. O terminal é um sandbox Linux isolado.</p>
          </div>

          <div className="panel">
            <div className="panel-head">
              <b>Atividade / contexto</b>
              <Bot size={14} color="#7cf7d4" />
            </div>
            <div className="activity-feed">
              {activity.map((item, index) => (
                <div key={index} className="activity-item">
                  <span className={`dot ${item.tone === "warn" ? "warn" : ""}`} />
                  <div>
                    <b>{item.title}</b>
                    <span>{item.detail}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <b>Clonar repositório (GitHub)</b>
              <GitBranch size={14} color="#7cf7d4" />
            </div>
            <label className="field">Repositório (owner/repo ou URL)
              <input value={repoUrl} onChange={e => setRepoUrl(e.target.value)} placeholder="Edrim2/Nexora-IA" />
            </label>
            <div className="row">
              <button className="small" onClick={() => void importRepoToTerminal()} disabled={repoBusy || !repoUrl.trim()}>
                <FolderSync size={12} /> {repoBusy ? "Importando..." : "Importar para /workspace"}
              </button>
            </div>
            {repoMsg && <p className="muted small">{repoMsg}</p>}
            <p className="muted small">Importa arquivos do GitHub via API e coloca no terminal Linux, sem depender de git dentro da VM.</p>
          </div>

          <div className="panel">
            <div className="panel-head">
              <b>Como usar</b>
              <FolderSync size={14} color="#7cf7d4" />
            </div>
            <div className="terminal-note">
              <b>1.</b> Clique em <b>Enviar projeto</b> para carregar os arquivos no Linux.
              <br /><b>2.</b> Peça um comando para a IA ou digite no terminal.
              <br /><b>3.</b> A IA do Studio também pode executar comandos no terminal Linux embutido (sandbox) quando você autorizar testes/execução.
              <div className="kbd-row">
                <span className="kbd">ls /workspace</span>
                <span className="kbd">cd /workspace</span>
                <span className="kbd">cat README.md</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
