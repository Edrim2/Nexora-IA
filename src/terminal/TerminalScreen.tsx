import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot, FolderSync, GitBranch, HardDrive, Play, RefreshCw, Shield, Square, TerminalSquare, UploadCloud
} from "lucide-react";

import { LinuxTerminal } from "../studio/LinuxTerminal.tsx";
import { listProjects, type Project } from "../studio/projects.ts";
import { linuxVm } from "../studio/linuxVm.ts";
import { loadAiSettings, generateWithAi } from "../ai/aiSettings.ts";
import { useAiSettings } from "../ai/useAiSettings.ts";
import { loadAutonomy, saveAutonomy, type AutonomyConfig } from "../runtime/autonomy.ts";
import { runMission, type MissionEvent, type MissionResult } from "../runtime/MissionRunner.ts";
import { GitHubConnector } from "../devintelligence/index.ts";

interface ActivityItem {
  title: string;
  detail: string;
  tone?: "ok" | "warn";
}

export default function TerminalScreen() {
  const [projects, setProjects] = useState<Project[]>(() => listProjects());
  const [projectId, setProjectId] = useState<string>("");
  const [repoUrl, setRepoUrl] = useState("");
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoMsg, setRepoMsg] = useState("");
  const [imported, setImported] = useState<{ owner: string; repo: string; files: Record<string, string> } | null>(null);

  const [goal, setGoal] = useState("");
  const [missionRunning, setMissionRunning] = useState(false);
  const [events, setEvents] = useState<MissionEvent[]>([]);
  const [mission, setMission] = useState<MissionResult | null>(null);
  const [missionError, setMissionError] = useState("");
  const [autonomy, setAutonomy] = useState<AutonomyConfig>(() => loadAutonomy());
  const [pushMsg, setPushMsg] = useState("");
  const stopRef = useRef(false);
  const { settings } = useAiSettings();

  useEffect(() => { setProjects(listProjects()); }, []);
  useEffect(() => {
    if (!projectId && projects.length > 0) setProjectId(projects[0].id);
  }, [projectId, projects]);

  const project = useMemo(
    () => projects.find(item => item.id === projectId) ?? projects[0] ?? null,
    [projects, projectId]
  );

  function refreshProjects() {
    const next = listProjects();
    setProjects(next);
    if (!next.find(item => item.id === projectId)) setProjectId(next[0]?.id ?? "");
  }

  function setAutonomyPatch(patch: Partial<AutonomyConfig>) {
    setAutonomy(saveAutonomy(patch));
  }

  async function importRepo() {
    const raw = repoUrl.trim();
    if (!raw || repoBusy) return;
    const m = raw.match(/github\.com\/([^/]+)\/([^/#?]+)/i) || raw.match(/^([^/\s]+)\/([^/\s]+)$/);
    if (!m) { setRepoMsg("Use owner/repo ou URL do GitHub."); return; }
    const owner = m[1];
    const repo = m[2].replace(/\.git$/i, "");
    const token = loadAiSettings().githubToken;
    setRepoBusy(true);
    setRepoMsg("Importando repositório...");
    try {
      const connector = new GitHubConnector({ tokenProvider: () => token || null });
      const files: Record<string, string> = {};
      const tree = await connector.listTree(owner, repo);
      const blobs = tree.filter(item => item.type === "blob").slice(0, 250);
      let skipped = 0;
      for (const file of blobs) {
        try { files[file.path] = await connector.readFile(owner, repo, file.path); } catch { skipped++; }
      }
      await linuxVm.boot();
      await linuxVm.pushProjectToVm(files);
      setImported({ owner, repo, files });
      setRepoMsg(`Repositório importado: ${Object.keys(files).length} arquivo(s) no /workspace (${skipped} ignorado(s)).`);
    } catch (error) {
      setImported(null);
      setRepoMsg(error instanceof Error ? error.message : "Falha ao importar repositório.");
    } finally {
      setRepoBusy(false);
    }
  }

  async function runMissionNow() {
    const objective = goal.trim();
    if (!objective || missionRunning) return;
    stopRef.current = false;
    setMissionRunning(true);
    setMission(null);
    setMissionError("");
    setEvents([]);
    setPushMsg("");

    const baseFiles = imported?.files ?? project?.files ?? {};
    try {
      const result = await runMission({
        goal: objective,
        autonomy,
        repo: imported ? { owner: imported.owner, repo: imported.repo } : null,
        files: Object.keys(baseFiles).length > 0 ? baseFiles : undefined,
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
        terminal: {
          run: (command, opts) => linuxVm.runCommand(command, { timeoutMs: opts?.timeoutMs }),
          pushFiles: files => linuxVm.pushProjectToVm(files),
          readFiles: () => linuxVm.pullFromVm()
        },
        onEvent: event => {
          setEvents(prev => [...prev, event]);
          if (stopRef.current) throw new Error("Missão interrompida pelo usuário.");
        }
      });
      setMission(result);
    } catch (error) {
      setMissionError(error instanceof Error ? error.message : String(error));
    } finally {
      setMissionRunning(false);
    }
  }

  async function pushToGitHub() {
    if (!imported) { setPushMsg("Importe um repositório primeiro."); return; }
    const token = loadAiSettings().githubToken;
    if (!token) { setPushMsg("Configure o token do GitHub em Configurações → IA."); return; }
    setPushMsg("Preparando commit...");
    try {
      const connector = new GitHubConnector({ tokenProvider: () => token });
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

      const branch = `nexora/missao-${Date.now().toString(36)}`;
      const created = await connector.createBranch(imported.owner, imported.repo, "main", branch).catch(async (error) => {
        // repositório pode usar outra branch padrão
        const info = await connector.getRepository(imported.owner, imported.repo);
        const base = (info as { defaultBranch?: string }).defaultBranch ?? "main";
        return connector.createBranch(imported.owner, imported.repo, base, branch);
      });

      const summaryLines = mission?.steps.slice(0, 8).map(s => `- ${s.command}`).join("\n") ?? "";
      const prepared = await connector.prepareCommit({
        owner: imported.owner,
        repo: imported.repo,
        branch: created.branch,
        message: `NEXORA: missão${goal.trim() ? ` "${goal.trim().slice(0, 60)}"` : ""}\n\n${summaryLines}`.trim(),
        changes
      });
      const pushed = await connector.push(prepared, { authorized: true });
      setPushMsg(`Enviado! Branch ${pushed.sha.slice(0, 7)} · ${changes.length} arquivo(s)${pushed.url ? ` · ${pushed.url}` : ""}`);
    } catch (error) {
      setPushMsg(error instanceof Error ? error.message : "Falha ao enviar ao GitHub.");
    }
  }

  const activity: ActivityItem[] = [
    {
      title: "Autonomia",
      detail: `Terminal ${autonomy.terminal ? "livre" : "manual"} · GitHub leitura ${autonomy.githubRead ? "livre" : "manual"} · envio ${autonomy.githubWrite ? "livre" : "sob clique"} · até ${autonomy.maxSteps} passos.`,
      tone: "ok"
    },
    {
      title: "Workspace",
      detail: imported
        ? `${imported.owner}/${imported.repo} · ${Object.keys(imported.files).length} arquivo(s) importado(s)`
        : project
          ? `${project.name} · ${Object.keys(project.files).length} arquivo(s)`
          : "Sem projeto. Importe um repositório ou crie um projeto no Studio.",
      tone: imported || project ? "ok" : "warn"
    }
  ];

  return (
    <div className="terminal-screen">
      <div className="terminal-hero">
        <div>
          <h2>Terminal <span>NEXORA</span></h2>
          <p>
            Dê um objetivo à NEXORA e ela trabalha no terminal como uma programadora:
            importa o repositório, executa comandos, lê os erros e continua até concluir.
            Você acompanha tudo em tempo real.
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
              <b>Missão da NEXORA</b>
              <Bot size={14} color="#7cf7d4" />
            </div>
            <label className="field">Objetivo
              <textarea
                className="input"
                rows={3}
                value={goal}
                onChange={e => setGoal(e.target.value)}
                placeholder="Ex.: analise o repositório importado, crie um jogo da velha em HTML e teste a sintaxe"
              />
            </label>
            <div className="row">
              <button className="primary small" onClick={() => void runMissionNow()} disabled={missionRunning || !goal.trim()}>
                <Play size={12} /> {missionRunning ? "Trabalhando..." : "Executar missão"}
              </button>
              <button className="small" onClick={() => { stopRef.current = true; }} disabled={!missionRunning}>
                <Square size={12} /> Parar
              </button>
              <button className="small" onClick={() => setEvents([])} disabled={missionRunning || events.length === 0}>
                Limpar
              </button>
            </div>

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
              <p className={mission.ok ? "ok-note" : "warn-note"}>
                {mission.ok ? "Missão concluída" : "Missão encerrada com pendências"} · {mission.steps.length} passo(s) · {mission.summary}
              </p>
            )}
          </div>

          <div className="panel">
            <div className="panel-head">
              <b>Repositório GitHub</b>
              <GitBranch size={14} color="#7cf7d4" />
            </div>
            <label className="field">Repositório (owner/repo ou URL)
              <input value={repoUrl} onChange={e => setRepoUrl(e.target.value)} placeholder="Edrim2/Nexora-IA" />
            </label>
            <div className="row">
              <button className="small" onClick={() => void importRepo()} disabled={repoBusy || !repoUrl.trim()}>
                <FolderSync size={12} /> {repoBusy ? "Importando..." : "Importar para /workspace"}
              </button>
              <button className="small" onClick={() => void pushToGitHub()} disabled={!imported || missionRunning}>
                <UploadCloud size={12} /> Enviar alterações
              </button>
            </div>
            {repoMsg && <p className="muted small">{repoMsg}</p>}
            {pushMsg && <p className="muted small">{pushMsg}</p>}
            <p className="muted small">
              O token do GitHub é lido de Configurações → IA. O envio cria uma branch nova e um commit com as
              alterações feitas no terminal.
            </p>
          </div>

          <div className="panel">
            <div className="panel-head">
              <b>Autonomia</b>
              <TerminalSquare size={14} color="#7cf7d4" />
            </div>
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
            <p className="muted small">
              Mesmo com autonomia total, comandos que destroem o sistema são bloqueados. Nada é simulado:
              cada passo mostra a saída real do terminal.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
