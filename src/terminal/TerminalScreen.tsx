import { useEffect, useMemo, useState } from "react";
import { HardDrive, RefreshCw, FolderSync, Bot, Shield } from "lucide-react";

import { LinuxTerminal } from "../studio/LinuxTerminal.tsx";
import { listProjects, type Project } from "../studio/projects.ts";
import { nexoraRuntime } from "../runtime/Runtime.ts";
import { getAiCore, getModelForProvider } from "../ai/aiSettings.ts";
import { useAiSettings } from "../ai/useAiSettings.ts";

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
              <b>Como usar</b>
              <FolderSync size={14} color="#7cf7d4" />
            </div>
            <div className="terminal-note">
              <b>1.</b> Clique em <b>Iniciar/Enviar projeto</b> para carregar os arquivos no Linux.
              <br /><b>2.</b> Use comandos como <span className="kbd">ls</span> <span className="kbd">cat arquivo</span> <span className="kbd">node --version</span> para inspecionar.
              <br /><b>3.</b> Enquanto a IA trabalha no Studio/Chat, volte aqui para acompanhar o que foi criado sem interromper o processo.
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
