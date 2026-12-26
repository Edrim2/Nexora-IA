import { useEffect, useRef, useState } from "react";
import { Code2, FolderGit2, Play, Search, ShieldCheck, Square, Trash2 } from "lucide-react";

import { generateWithAi } from "../ai/aiSettings.ts";
import { executeAgentTool } from "../agents/agentExecutor.ts";
import {
  idleAgentSnapshot,
  NexoraAgentSession,
  type AgentSessionSnapshot
} from "../agents/AgentSession.ts";
import {
  AGENT_KINDS,
  describeToolCall,
  findAgentTool,
  type AgentKind,
  type AgentToolCall
} from "../agents/protocol.ts";

const ICONS: Record<AgentKind, typeof Code2> = {
  code: Code2,
  github: FolderGit2,
  research: Search
};

const HINTS: Record<AgentKind, string> = {
  code: "Arquivos ficam num workspace local do agente no dispositivo. Comandos rodam no terminal Linux embutido (VM) e sincronizam o workspace em /workspace.",
  github: "Usa o token do GitHub configurado em Ferramentas → IA. Leituras e commits reais só acontecem nas ferramentas que você confirmar.",
  research: "Usa o SearXNG configurado na aba Pesquisa. Sem provedor configurado, o agente informa que não conseguiu pesquisar."
};

const STATUS_LABEL: Record<AgentSessionSnapshot["status"], string> = {
  idle: "Pronto para começar",
  thinking: "Agente pensando…",
  awaiting_confirmation: "Aguardando sua confirmação",
  running_tool: "Executando ferramenta…",
  done: "Concluído",
  error: "Erro"
};

function formatArgs(call: AgentToolCall): string {
  const entries = Object.entries(call.args);
  if (entries.length === 0) return "(sem argumentos)";
  const lines = entries.map(([key, value]) => {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    if (key === "content" && text.length > 2000) {
      return `${key}: ${text.slice(0, 2000)}\n… (${text.length} caracteres no total)`;
    }
    return `${key}: ${text}`;
  });
  return lines.join("\n");
}

export default function AgentsTool() {
  const [kind, setKind] = useState<AgentKind>("code");
  const [goal, setGoal] = useState("");
  const [snapshot, setSnapshot] = useState<AgentSessionSnapshot>(() => idleAgentSnapshot("code"));
  const sessionRef = useRef<NexoraAgentSession | null>(null);

  useEffect(() => () => { sessionRef.current?.stop(); }, []);

  function buildSession(agentKind: AgentKind): NexoraAgentSession {
    return new NexoraAgentSession(agentKind, {
      ask: async (prompt, options) => {
        const result = await generateWithAi(prompt, {
          history: [{ role: "system", content: options.systemPrompt }],
          maxTokens: 900,
          temperature: 0.2,
          signal: options.signal
        });
        return result.text;
      },
      executeTool: call => executeAgentTool(agentKind, call),
      onUpdate: next => setSnapshot(next),
      maxSteps: 6
    });
  }

  function changeKind(next: AgentKind) {
    if (sessionRef.current?.isBusy()) return;
    setKind(next);
    sessionRef.current = null;
    setSnapshot(idleAgentSnapshot(next));
  }

  async function start() {
    const clean = goal.trim();
    if (!clean) return;
    const session = sessionRef.current ?? (sessionRef.current = buildSession(kind));
    setGoal("");
    try {
      await session.start(clean);
    } catch (error) {
      setSnapshot({
        ...session.getSnapshot(),
        status: "error",
        error: error instanceof Error ? error.message : "Não foi possível iniciar o agente."
      });
    }
  }

  function reset() {
    if (sessionRef.current?.isBusy()) return;
    sessionRef.current = null;
    setSnapshot(idleAgentSnapshot(kind));
  }

  const busy = snapshot.status === "thinking"
    || snapshot.status === "awaiting_confirmation"
    || snapshot.status === "running_tool";
  const pending = snapshot.status === "awaiting_confirmation" ? snapshot.pending : null;
  const pendingDefinition = pending ? findAgentTool(kind, pending.tool) : undefined;

  return (
    <div className="panel agents-panel">
      <div className="panel-head">
        <b>Agentes com ferramentas</b>
        <span className="muted small">uma ferramenta por vez · você confirma cada ação</span>
      </div>

      <div className="agent-kind-row" role="tablist" aria-label="Tipo de agente">
        {AGENT_KINDS.map(item => {
          const Icon = ICONS[item.id];
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={kind === item.id}
              disabled={busy}
              className={`agent-kind${kind === item.id ? " active" : ""}`}
              onClick={() => changeKind(item.id)}
            >
              <b><Icon size={13} /> {item.label}</b>
              <small>{item.description}</small>
            </button>
          );
        })}
      </div>
      <p className="muted small">{HINTS[kind]}</p>

      <label className="field">Objetivo do agente
        <textarea
          className="input"
          rows={3}
          value={goal}
          disabled={busy}
          onChange={event => setGoal(event.target.value)}
          placeholder={kind === "code"
            ? "Ex.: crie um script Node que valide CPF e rode um teste simples"
            : kind === "github"
              ? "Ex.: leia o README do repositório Edrim2/Nexora-IA e salve uma seção de exemplos em docs/exemplos.md"
              : "Ex.: pesquise as novidades do Node.js 24 e resuma com fontes"}
        />
      </label>

      <div className="row wrap">
        <button className="primary small" disabled={busy || !goal.trim()} onClick={() => void start()}>
          <Play size={13} /> Iniciar agente
        </button>
        {busy && (
          <button className="small" onClick={() => sessionRef.current?.stop()}>
            <Square size={12} /> Parar
          </button>
        )}
        {!busy && snapshot.entries.length > 0 && (
          <button className="small" onClick={reset}>
            <Trash2 size={12} /> Limpar execução
          </button>
        )}
        <span className="agent-status" role="status">
          {snapshot.status === "error" && snapshot.error ? snapshot.error : STATUS_LABEL[snapshot.status]}
          {snapshot.goal ? ` · ${snapshot.steps}/${snapshot.maxSteps} passos` : ""}
        </span>
      </div>

      {snapshot.entries.length > 0 && (
        <div className="agent-transcript" aria-live="polite">
          {snapshot.entries.map(entry => {
            if (entry.role === "user") {
              return <div key={entry.id} className="agent-entry user"><b>Você:</b> {entry.text}</div>;
            }
            if (entry.role === "assistant") {
              return <div key={entry.id} className="agent-entry assistant"><b>Agente:</b> {entry.text}</div>;
            }
            if (entry.role === "tool_call") {
              return (
                <div key={entry.id} className="agent-entry tool_call">
                  <b>Ferramenta confirmada:</b> {entry.text}
                </div>
              );
            }
            if (entry.role === "tool_result") {
              return (
                <div key={entry.id} className={`agent-entry tool_result ${entry.ok ? "ok" : "fail"}`}>
                  <b>{entry.ok ? "Resultado" : "Falhou / recusado"}:</b> {entry.text}
                  {entry.output && <pre className="agent-output">{entry.output}</pre>}
                </div>
              );
            }
            return <div key={entry.id} className="agent-entry system">{entry.text}</div>;
          })}
        </div>
      )}

      {snapshot.sources.length > 0 && (
        <div className="agent-sources">
          <span className="muted-note">Fontes consultadas:</span>
          {snapshot.sources.map(source => (
            <a key={source} href={source} target="_blank" rel="noreferrer">{source}</a>
          ))}
        </div>
      )}

      {snapshot.status === "error" && snapshot.error && (
        <div className="chat-error" role="alert"><b>Agente</b><span>{snapshot.error}</span></div>
      )}

      {pending && (
        <div className="agent-confirm" role="alert">
          <div className="agent-confirm-head">
            <ShieldCheck size={14} />
            <b>Confirmar ação?</b>
            <span className="memory-kind">{pending.tool}</span>
            <span className="muted small">{pendingDefinition?.write ? "altera arquivos/commits ou executa comando" : "somente leitura"}</span>
          </div>
          <p><b>{describeToolCall(kind, pending)}</b></p>
          {pending.thought && <p className="muted small">Motivo do agente: {pending.thought}</p>}
          <details>
            <summary className="muted small">Ver argumentos propostos</summary>
            <pre className="agent-args">{formatArgs(pending)}</pre>
          </details>
          <div className="row wrap">
            <button className="primary small" onClick={() => void sessionRef.current?.confirm()}>
              Confirmar e executar
            </button>
            <button className="danger small" onClick={() => void sessionRef.current?.reject()}>
              Recusar
            </button>
          </div>
        </div>
      )}

      {snapshot.status === "thinking" && <p className="muted small">Consultando o modelo configurado…</p>}
    </div>
  );
}
