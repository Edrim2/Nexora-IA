import { useEffect, useRef, useState } from "react";
import {
  ArrowUp, BrainCircuit, Bot, Code2, Compass, Cpu, Menu,
  MessageSquare, Plus, Search, Settings2, Sparkles, Wrench, X, Square
} from "lucide-react";

import { createNexoraCore } from "./core/NexoraCore.ts";
import { runChatTurn } from "./chat/chatService.ts";
import { LocalEngine } from "./ai/LocalEngine";
import type { ChatMessage } from "./ai/types";
import { CHAT_DEFAULT_MAX_TOKENS, trimHistory } from "./ai/localAiContract.ts";

import Studio from "./studio/Studio";
import Research from "./research/Research";
import Tools from "./tools/Tools";
import { ErrorBoundary } from "./app/ErrorBoundary.tsx";

import { nexoraRuntime } from "./runtime/Runtime";
import type { CompatibilityResult } from "./compatibility/CompatibilityTypes";
import type { DeviceInfo, AppStorageInfo } from "./services/DeviceService";

type Section = "chat" | "studio" | "research" | "tools";

const sections: { id: Section; label: string; icon: typeof Bot }[] = [
  { id: "chat", label: "Conversar", icon: MessageSquare },
  { id: "studio", label: "Studio", icon: Code2 },
  { id: "research", label: "Pesquisa", icon: Compass },
  { id: "tools", label: "Ferramentas", icon: Wrench }
];

const localEngine = new LocalEngine();

const core = createNexoraCore();

export default function App() {
  const [section, setSection] = useState<Section>("chat");
  const [drawer, setDrawer] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [localConfigured, setLocalConfigured] = useState(false);
  const [localStatusMessage, setLocalStatusMessage] = useState(
    "Verificando motor local..."
  );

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

    localEngine.getStatus().then(status => {
      if (active) {
        setLocalConfigured(status.available);
        setLocalStatusMessage(status.message);
      }
    }).catch(error => {
      if (active) {
        setLocalConfigured(false);
        setLocalStatusMessage(
          error instanceof Error ? error.message : String(error)
        );
      }
    });

    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, []);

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
        { history, signal: controller.signal, maxTokens },
        core
      );

      if (controller.signal.aborted) return;

      setMessages(previous => [
        ...previous,
        {
          role: "assistant",
          content: result.text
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
        : "Não foi possível conectar ao motor local.";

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

  function newChat() {
    if (loading) return;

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

        <div className="sidebar-bottom">
          <div className="engine-card">
            <div className="engine-icon">
              <Cpu size={18} />
            </div>

            <div>
              <b>Motor de IA</b>
              <small>
                {localConfigured
                  ? "Motor local conectado"
                  : "Aguardando NEXORA Core"}
              </small>

              {!localConfigured && (
                <small className="muted-note" role="status">
                  {localStatusMessage}
                </small>
              )}
            </div>

            <i />
          </div>

          <button
            className="nav-item settings"
            onClick={() => setSection("tools")}
            title="Ferramentas e diagnóstico"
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
                  {localConfigured
                    ? "IA LOCAL CONECTADA"
                    : "AGUARDANDO MOTOR LOCAL"}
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
                      : "IA executada localmente neste dispositivo."}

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

              {!localConfigured && (
                <div className="chat-error" role="status">
                  <b>Diagnóstico do motor local</b>
                  <span>{localStatusMessage}</span>
                </div>
              )}

              {error && (
                <div className="chat-error" role="alert">
                  <b>Não foi possível obter uma resposta.</b>
                  <span>{error}</span>
                </div>
              )}

              <p className="footnote">
                NEXORA AI · Respostas reais, sem simulações.
              </p>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
