import { useEffect, useRef, useState } from "react";
import {
  ArrowUp, BrainCircuit, Bot, Code2, Compass, Cpu, Menu,
  MessageSquare, Plus, Search, Settings2, Sparkles, TerminalSquare, Wrench, X, Square
} from "lucide-react";

import { getAiCore, getModelForProvider } from "./ai/aiSettings.ts";
import { useAiSettings } from "./ai/useAiSettings.ts";
import { runChatTurn } from "./chat/chatService.ts";
import {
  type Conversation, type StoredMessage, deleteConversation, loadConversations,
  newConversationId, saveConversations, titleFrom, upsertConversation
} from "./chat/conversations.ts";
import type { ChatMessage } from "./ai/types";
import { CHAT_DEFAULT_MAX_TOKENS, trimHistory } from "./ai/localAiContract.ts";

import Studio from "./studio/Studio";
import Research from "./research/Research";
import Tools from "./tools/Tools";
import TerminalScreen from "./terminal/TerminalScreen";
import { ErrorBoundary } from "./app/ErrorBoundary.tsx";

import { nexoraRuntime } from "./runtime/Runtime";
import type { CompatibilityResult } from "./compatibility/CompatibilityTypes";
import type { DeviceInfo, AppStorageInfo } from "./services/DeviceService";

type Section = "chat" | "studio" | "research" | "tools" | "terminal";

const sections: { id: Section; label: string; icon: typeof Bot }[] = [
  { id: "chat", label: "Conversar", icon: MessageSquare },
  { id: "studio", label: "Studio", icon: Code2 },
  { id: "terminal", label: "Terminal", icon: TerminalSquare },
  { id: "research", label: "Pesquisa", icon: Compass },
  { id: "tools", label: "Ferramentas", icon: Wrench }
];

export default function App() {
  const [section, setSection] = useState<Section>("chat");
  const [drawer, setDrawer] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>(() => loadConversations());
  const [currentId, setCurrentId] = useState<string>(() => newConversationId());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const { settings: aiSettings } = useAiSettings();
  const [aiConfigured, setAiConfigured] = useState(false);
  const [aiStatusMessage, setAiStatusMessage] = useState(
    "Verificando provedor de IA..."
  );
  const [aiProviderLabel, setAiProviderLabel] = useState("NEXORA");
  const [aiModel, setAiModel] = useState("nexora-1");

  const [runtimeReady, setRuntimeReady] = useState(false);
  const [runtimeError, setRuntimeError] = useState("");
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [appStorage, setAppStorage] = useState<AppStorageInfo | null>(null);
  const [compatibility, setCompatibility] =
    useState<CompatibilityResult | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [maxTokens, setMaxTokens] = useState<number>(CHAT_DEFAULT_MAX_TOKENS);

  const title =
    sections.find(item => item.id === section)?.label ?? "Conversar";

  useEffect(() => {
    let active = true;

    async function initializeRuntime() {
      try {
        const status = await nexoraRuntime.initialize();

        if (!active) return;

        if (status.state !== "ready") {
          setRuntimeError(status.error ?? "Runtime indisponível.");
          return;
        }

        setRuntimeReady(true);

        const info = nexoraRuntime.device.getInfo();
        setDeviceInfo(info);

        const storage = await nexoraRuntime.getAppStorageInfo();

        if (!active) return;

        setAppStorage(storage);

        const result = await nexoraRuntime.evaluateCompatibility({
          id: "nexora-base",
          name: "NEXORA Base",
          platforms: ["android", "ios", "web"],
          minLogicalCores: 2
        });

        if (active) setCompatibility(result);
      } catch (err) {
        if (active) {
          setRuntimeError(
            err instanceof Error
              ? err.message
              : "Falha ao inicializar o NEXORA Core."
          );
        }
      }
    }

    initializeRuntime();

    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    let active = true;

    async function refreshAiStatus() {
      try {
        const core = getAiCore();
        const engines = await core.listEngines();
        const current = engines.find(engine => engine.id === aiSettings.provider)
          ?? engines[0];
        if (!active) return;
        setAiProviderLabel(current?.label ?? aiSettings.provider);
        setAiModel(getModelForProvider(aiSettings));
        setAiConfigured(Boolean(current?.available));
        setAiStatusMessage(
          current
            ? current.available
              ? `${current.label} · ${getModelForProvider(aiSettings)}`
              : `Configure o provedor ${current.label} em Configurações → IA.`
            : "Provedor de IA não encontrado."
        );
      } catch (error) {
        if (!active) return;
        setAiConfigured(false);
        setAiStatusMessage(error instanceof Error ? error.message : String(error));
      }
    }

    void refreshAiStatus();
    return () => { active = false; };
  }, [aiSettings]);

  useEffect(() => {
    if (messages.length === 0) return;
    try {
      setConversations(previous => {
        const next = upsertConversation(previous, {
          id: currentId,
          title: titleFrom(messages),
          updatedAt: Date.now(),
          messages
        });
        try { saveConversations(next); } catch { /* storage cheio: não trava o chat */ }
        return next;
      });
    } catch {
      // nunca bloquear o chat por falha de persistência
    }
  }, [messages, currentId]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({
        behavior: loading ? "auto" : "smooth",
        block: "end"
      });
    });

    return () => cancelAnimationFrame(frame);
  }, [messages, loading]);

  async function sendMessage(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    const content = prompt.trim();

    if (!content || loading) return;

    abortRef.current?.abort();

    const controller = new AbortController();
    abortRef.current = controller;

    const history = trimHistory([...messages]);

    setMessages(previous => [
      ...previous,
      { role: "user", content }
    ]);

    setPrompt("");
    setError("");
    setLoading(true);

    try {
      const result = await runChatTurn(
        content,
        { history, signal: controller.signal, maxTokens }
      );

      if (controller.signal.aborted) return;

      setMessages(previous => [
        ...previous,
        {
          role: "assistant",
          content: result.text,
          sources: result.sources,
          failures: result.failures
        }
      ]);
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        return;
      }

      const message = err instanceof Error
        ? err.message
        : "Não foi possível conectar ao provedor de IA.";

      setError(message);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }

  function stopGeneration() {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
  }

  function openConversation(conv: Conversation) {
    if (loading) return;
    setCurrentId(conv.id);
    setMessages(conv.messages);
    setPrompt("");
    setError("");
    setSection("chat");
    setDrawer(false);
  }

  function removeConversation(id: string) {
    if (loading) return;
    setConversations(previous => {
      const next = deleteConversation(previous, id);
      saveConversations(next);
      return next;
    });
    if (id === currentId) {
      setCurrentId(newConversationId());
      setMessages([]);
      setPrompt("");
      setError("");
    }
  }

  function newChat() {
    if (loading) return;

    setCurrentId(newConversationId());
    setMessages([]);
    setPrompt("");
    setError("");
    setSection("chat");
    setDrawer(false);
  }
    return (
    <div className="app">
      {drawer && (
        <button
          className="scrim"
          aria-label="Fechar menu"
          onClick={() => setDrawer(false)}
        />
      )}

      <aside className={`sidebar ${drawer ? "open" : ""}`}>
        <div className="brand">
          <div className="brand-icon">
            <BrainCircuit size={23} />
          </div>

          <div>
            <b>NEXORA</b>
            <small>INTELLIGENCE STUDIO</small>
          </div>

          <button
            className="close-menu"
            onClick={() => setDrawer(false)}
            aria-label="Fechar"
          >
            <X size={19} />
          </button>
        </div>

        <button className="new-chat" onClick={newChat}>
          <Plus size={18} /> Nova conversa
        </button>

        <div className="section-label">ESPAÇO DE TRABALHO</div>

        <nav>
          {sections.map(item => {
            const Icon = item.icon;

            return (
              <button
                key={item.id}
                className={`nav-item ${
                  section === item.id ? "active" : ""
                }`}
                onClick={() => {
                  setSection(item.id);
                  setDrawer(false);
                }}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="section-label">RECENTES</div>

        <nav>
          {conversations.length === 0 && (
            <small className="muted-note">Nenhuma conversa salva ainda.</small>
          )}

          {conversations.slice(0, 12).map(conv => (
            <div
              key={conv.id}
              className="nav-item"
              style={{ display: "flex", alignItems: "center", gap: 6 }}
            >
              <button
                onClick={() => openConversation(conv)}
                style={{
                  flex: 1,
                  textAlign: "left",
                  background: "none",
                  border: "none",
                  color: "inherit",
                  font: "inherit",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap"
                }}
              >
                {conv.title}
              </button>
              <button
                aria-label="Apagar conversa"
                title="Apagar"
                onClick={() => removeConversation(conv.id)}
                style={{ background: "none", border: "none", color: "inherit", padding: 2 }}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="engine-card">
            <div className="engine-icon">
              <Cpu size={18} />
            </div>

            <div>
              <b>{aiProviderLabel}</b>
              <small>
                {aiConfigured
                  ? `Modelo ${aiModel}`
                  : "Configure em Configurações → IA"}
              </small>

              {!aiConfigured && (
                <small className="muted-note" role="status">
                  {aiStatusMessage}
                </small>
              )}
            </div>

            <i />
          </div>

          <button
            className="nav-item settings"
            onClick={() => setSection("tools")}
            title="Configurações de IA e ferramentas"
          >
            <Settings2 size={18} />
            <span>Configurações</span>
          </button>

          <div className="version">
            NEXORA AI
            <span>ANDROID · v0.1.0</span>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <button
            className="menu-button"
            onClick={() => setDrawer(true)}
            aria-label="Abrir menu"
          >
            <Menu size={21} />
          </button>

          <div className="page-title">{title}</div>

          <div className="top-status">
            <i />
            <span>Prévia</span>
          </div>
        </header>

        {section === "studio" ? (
          <section className="content studio-content">
            <ErrorBoundary label="Studio" resetKey={section}>
              <Studio />
            </ErrorBoundary>
          </section>
        ) : section === "terminal" ? (
          <section className="content studio-content">
            <ErrorBoundary label="Terminal" resetKey={section}>
              <TerminalScreen />
            </ErrorBoundary>
          </section>
        ) : section === "research" ? (
          <section className="content studio-content">
            <ErrorBoundary label="Pesquisa" resetKey={section}>
              <Research />
            </ErrorBoundary>
          </section>
        ) : section === "tools" ? (
          <section className="content studio-content">
            <ErrorBoundary label="Ferramentas" resetKey={section}>
              <Tools />
            </ErrorBoundary>
          </section>
        ) : (
          <section className={`content ${
            section === "chat" && messages.length > 0
              ? "has-messages"
              : ""
          }`}>
            {messages.length > 0 ? (
              <div className="chat-thread">
                <div className="chat-messages" aria-live="polite">
                  {messages.map((message, index) => (
                    <div
                      key={index}
                      className={`message-row ${message.role}`}
                    >
                      <div className="message-avatar">
                        {message.role === "assistant"
                          ? <BrainCircuit size={17} />
                          : <Bot size={17} />}
                      </div>

                      <div className="message-bubble">
                        <div className="message-meta">
                          {message.role === "assistant"
                            ? "NEXORA"
                            : "VOCÊ"}
                        </div>

                        <div className="message-text">
                          {message.content}
                        </div>

                        {message.sources && message.sources.length > 0 && (
                          <small className="muted-note" style={{ display: "block", marginTop: 6 }}>
                            Fonte: {message.sources.join(", ")}
                          </small>
                        )}

                        {message.failures && message.failures.length > 0 && (
                          <small className="muted-note" style={{ display: "block", marginTop: 6 }}>
                            Não consegui abrir: {message.failures.join("; ")}
                          </small>
                        )}
                      </div>
                    </div>
                  ))}

                  {loading && (
                    <div className="message-row assistant">
                      <div className="message-avatar">
                        <BrainCircuit size={17} />
                      </div>

                      <div className="message-bubble">
                        <div className="message-meta">NEXORA</div>
                        <div className="typing-indicator">
                          <span />
                          <span />
                          <span />
                        </div>
                      </div>
                    </div>
                  )}

                  <div ref={endRef} />
                </div>
              </div>
            ) : (
              <div className="welcome">
                <div className="eyebrow">
                  <Sparkles size={13} />
                  SEU ESPAÇO DE CRIAÇÃO
                </div>

                <div className="hero-icon">
                  <BrainCircuit size={36} />
                </div>

                <h1>
                  O próximo passo
                  <br />
                  <span>começa com uma ideia.</span>
                </h1>

                <p>
                  A NEXORA está tomando forma. Um espaço para pensar,
                  investigar e transformar ideias em projetos.
                </p>

                <div className="cards">
                  <button onClick={() => setSection("studio")}>
                    <Code2 />
                    <b>Criar um projeto</b>
                    <small>Transforme uma ideia em software</small> 
                                      </button>

                  <button onClick={() => setSection("research")}>
                    <Search />
                    <b>Investigar</b>
                    <small>Organize perguntas e evidências</small>
                  </button>

                  <button onClick={() => setSection("tools")}>
                    <BrainCircuit />
                    <b>Explorar ferramentas</b>
                    <small>Conheça os módulos da NEXORA</small>
                  </button>
                </div>

                {runtimeError && (
                  <span className="muted-note">
                    Diagnóstico: {runtimeError}
                  </span>
                )}
              </div>
            )}

            <div className="composer-area">
              <div className="composer-label">
                <span>ASSISTENTE</span>
                <span className="offline">
                  <i />
                  {aiConfigured
                    ? `IA VIA ${aiProviderLabel.toUpperCase()}`
                    : "PROVEDOR DE IA NÃO CONFIGURADO"}
                </span>
              </div>

              <form className="composer" onSubmit={sendMessage}>
                <textarea
                  value={prompt}
                  onChange={event => setPrompt(event.target.value)}
                  placeholder="Escreva sua ideia..."
                  rows={2}
                  disabled={loading}
                />

                <div className="composer-bottom">
                  <span className="speed-row">
                    {loading
                      ? "NEXORA está processando..."
                      : `Provedor: ${aiProviderLabel} · modelo: ${aiModel}`}

                    <label
                      className="tokens"
                      title="Menos tokens = resposta mais rápida"
                    >
                      tokens
                      <input
                        type="number"
                        min={1}
                        max={4096}
                        step={16}
                        value={maxTokens}
                        onChange={e => setMaxTokens(
                          Math.max(
                            1,
                            Math.min(
                              4096,
                              Number(e.target.value) || CHAT_DEFAULT_MAX_TOKENS
                            )
                          )
                        )}
                      />
                    </label>
                  </span>

                  {loading ? (
                    <button
                      type="button"
                      className="stop-button"
                      onClick={stopGeneration}
                      aria-label="Parar geração"
                      title="Parar"
                    >
                      <Square size={14} />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!prompt.trim()}
                      aria-label="Enviar mensagem"
                    >
                      <ArrowUp size={19} />
                    </button>
                  )}
                </div>
              </form>

              {!aiConfigured && (
                <div className="chat-error" role="status">
                  <b>Provedor de IA não configurado</b>
                  <span>{aiStatusMessage}</span>
                </div>
              )}

              {error && (
                <div className="chat-error" role="alert">
                  <b>Não foi possível obter uma resposta.</b>
                  <span>{error}</span>
                </div>
              )}

              <p className="footnote">
                NEXORA AI · Respostas reais, sem simulações. · /sh comando · /agente objetivo (terminal autônomo)
              </p>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
