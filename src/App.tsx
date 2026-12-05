import { useEffect, useRef, useState } from "react";
import {
  ArrowUp, BrainCircuit, Bot, Code2, Compass, Cpu, GitBranch, Menu,
  MessageSquare, Plus, Search, Settings2, Sparkles, Wrench, X
} from "lucide-react";

import { FreeAIEngine } from "./ai/FreeAIEngine";
import { HybridEngine } from "./ai/HybridEngine";
import { nexoraRuntime } from "./runtime/Runtime";
import { LocalEngine } from "./ai/LocalEngine";
import type { ChatMessage } from "./ai/types";

import { GitHubService } from "./services/GitHubService";
import { UpdateService } from "./services/UpdateService";
import type { CompatibilityResult } from "./compatibility/CompatibilityTypes";
import type { DeviceInfo, AppStorageInfo } from "./services/DeviceService";

type Section = "chat" | "studio" | "research" | "tools" | "github";

const sections: { id: Section; label: string; icon: typeof Bot }[] = [
  { id: "chat", label: "Conversar", icon: MessageSquare },
  { id: "studio", label: "Studio", icon: Code2 },
  { id: "research", label: "Pesquisa", icon: Compass },
  { id: "tools", label: "Ferramentas", icon: Wrench },
  { id: "github", label: "GitHub", icon: GitBranch }
];

import { StorageService } from "./storage/StorageService";

const storage = new StorageService();
const savedConfig = storage.get<{ provider: string; apiKey: string; model?: string; baseUrl?: string }>("nexora_ai_config");
// Sempre usa um provedor 100% gratuito e sem chave de API por padrão
const defaultConfig = { provider: "pollinations", apiKey: "", model: undefined, baseUrl: undefined };
const effectiveConfig = savedConfig && FreeAIEngine.getProviders()[savedConfig.provider]?.noKeyRequired
  ? savedConfig
  : defaultConfig;
const freeEngine = new FreeAIEngine(effectiveConfig);

const savedGitHubToken = storage.get<string>("nexora_github_token") || "";
const githubService = new GitHubService(savedGitHubToken);
const updateService = new UpdateService();

const engine = new HybridEngine({
  local: new LocalEngine(),
  cloud: freeEngine,
  mode: "cloud"
});

function renderCodeBlocks(text: string) {
  const parts = text.split(/(```[\\s\\S]*?```)/g);
  return parts.map((part, i) => {
    const match = part.match(/^```(\\w*)\\n?([\\s\\S]*?)```$/);
    if (match) {
      const lang = match[1] || "code";
      const code = match[2].replace(/\\n$/, "");
      return (
        <div key={i} className="code-block">
          <div className="code-header">
            <span>{lang}</span>
            <button onClick={() => navigator.clipboard?.writeText(code)}>Copiar</button>
          </div>
          <pre><code>{code}</code></pre>
        </div>
      );
    }
    return <span key={i} style={{ whiteSpace: "pre-wrap" }}>{part}</span>;
  });
}

export default function App() {
  const [section, setSection] = useState<Section>("chat");
  const [codeMode, setCodeMode] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [provider, setProvider] = useState(effectiveConfig.provider);
  const [apiKey, setApiKey] = useState(effectiveConfig.apiKey);
  const [model, setModel] = useState(effectiveConfig.model || "");
  const [baseUrl, setBaseUrl] = useState(effectiveConfig.baseUrl || "");
  const [githubToken, setGithubToken] = useState(savedGitHubToken);
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [storageInfo, setStorageInfo] = useState<AppStorageInfo | null>(null);
  const [compatibility, setCompatibility] = useState<CompatibilityResult | null>(null);
  const [updateInfo, setUpdateInfo] = useState<{ version: string; notes?: string; url?: string } | null>(null);
  const [showServerModal, setShowServerModal] = useState(false);
  const [serverLocation, setServerLocation] = useState<"dedicated" | "downloads">("dedicated");
  const [serverName, setServerName] = useState("nexora-server");
  const [serverCreatedPath, setServerCreatedPath] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    // Auto-prompt server creation on first run (Electron only)
    if ((window as any).electronAPI && !localStorage.getItem("nexora_server_prompted")) {
      localStorage.setItem("nexora_server_prompted", "1");
      setShowServerModal(true);
    }
    updateService.requestPermission();
    updateService.check().then(info => {
      if (info) {
        setUpdateInfo(info);
        updateService.notify(info);
      }
    });
  }, []);

  useEffect(() => {
    nexoraRuntime.initialize().then(status => {
      if (status.state === "ready") {
        setDeviceInfo(nexoraRuntime.device.getInfo());
        nexoraRuntime.getAppStorageInfo().then(setStorageInfo);
      }
    });
  }, []);

  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [messages, loading]);

  const saveSettings = () => {
    storage.set("nexora_ai_config", { provider, apiKey, model, baseUrl });
    freeEngine.updateConfig({ provider, apiKey, model, baseUrl });
    githubService.updateToken(githubToken);
    storage.set("nexora_github_token", githubToken);
    setSettingsSaved(true);
    setTimeout(() => setSettingsSaved(false), 2000);
  };

  const sendMessage = async () => {
    if (!input.trim() || loading) return;

    const userMsg: ChatMessage = { role: "user", content: input.trim() };
    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    setInput("");
    setLoading(true);
    setError("");

    try {
      const result = await engine.generate(userMsg.content, messages);
      setMessages([...newMessages, { role: "assistant", content: result.text }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro desconhecido.");
    } finally {
      setLoading(false);
      textareaRef.current?.focus();
    }
  };

  const createServer = async () => {
    const api = (window as any).electronAPI;
    // Desktop (Electron)
    if (api) {
      let folder: string | null = null;
      if (serverLocation === "downloads") {
        folder = await api.getDownloadsPath();
      } else {
        folder = await api.selectServerFolder();
      }
      if (!folder) return;
      try {
        const result = await api.createServer(folder, serverName);
        setServerCreatedPath(result.path);
      } catch (e) {
        alert("Erro ao criar servidor: " + (e as Error).message);
      }
      return;
    }
    // Mobile/Web: use File System Access API if available
    if ("showDirectoryPicker" in window) {
      try {
        const dirHandle = await (window as any).showDirectoryPicker({ mode: "readwrite" });
        const serverDir = await dirHandle.getDirectoryHandle(serverName, { create: true });
        const fileHandle = await serverDir.getFileHandle("server.json", { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(JSON.stringify({ name: serverName, createdAt: new Date().toISOString(), port: 8080 }, null, 2));
        await writable.close();
        const readmeHandle = await serverDir.getFileHandle("README.txt", { create: true });
        const rw = await readmeHandle.createWritable();
        await rw.write("Servidor NEXORA criado nesta pasta.\n");
        await rw.close();
        setServerCreatedPath(serverName);
      } catch (e) {
        if ((e as Error).name !== "AbortError") {
          alert("Erro ao criar servidor: " + (e as Error).message);
        }
      }
      return;
    }
    // Fallback: store config in localStorage
    const cfg = { name: serverName, createdAt: new Date().toISOString(), port: 8080 };
    localStorage.setItem("nexora_server_" + serverName, JSON.stringify(cfg));
    setServerCreatedPath(serverName + " (salvo localmente)");
  };

  const newChat = () => {
    setMessages([]);
    setError("");
    setSection("chat");
    setDrawer(false);
  };

  const checkCompatibility = async () => {
    if (!deviceInfo) return;
    const result = await nexoraRuntime.evaluateCompatibility({
      id: "test-module",
      name: "Módulo de Teste",
      platforms: ["android", "ios", "web"],
      minLogicalCores: 4,
      minMemoryGB: 4,
      minStorageGB: 1
    });
    setCompatibility(result);
  };

  return (
    <div className="app">
      {drawer && <button className="scrim" onClick={() => setDrawer(false)} aria-label="Fechar menu" />}

      <aside className={`sidebar ${drawer ? "open" : ""}`} role="navigation">
        <div className="brand">
          <span className="brand-icon"><BrainCircuit size={22} /></span>
          <div><b>NEXORA</b><small>INTELLIGENCE CORE</small></div>
          <button className="close-menu" onClick={() => setDrawer(false)} aria-label="Fechar menu"><X size={18} /></button>
        </div>

        <button className="new-chat" onClick={newChat}><Plus size={15} /> Nova conversa</button>

        <p className="section-label">WORKSPACE</p>
        <nav>
          {sections.map(s => (
            <button
              key={s.id}
              className={`nav-item ${section === s.id ? "active" : ""}`}
              onClick={() => { setSection(s.id); setDrawer(false); }}
            >
              <s.icon size={16} />
              {s.label}
              {s.id === "studio" && <small>NOVO</small>}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="engine-card">
            <Cpu size={17} className="engine-icon" />
            <div><b>Motor Híbrido</b><small>Local + Cloud</small></div>
            <i aria-label="Motor online" />
          </div>
          <button className="nav-item settings" onClick={() => setShowSettings(true)}>
            <Settings2 size={16} /> Configurações
          </button>
          <p className="version">V.1.0.0<span>NEXORA ENGINE ACTIVE</span></p>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <button className="menu-button" onClick={() => setDrawer(true)} aria-label="Abrir menu"><Menu size={19} /></button>
          <span className="page-title">{sections.find(s => s.id === section)?.label}</span>
          <button onClick={() => setCodeMode(!codeMode)} style={{ background: codeMode ? "#6366f1" : "transparent", border: "1px solid #6366f1", color: "#fff", padding: "4px 10px", borderRadius: 6, fontSize: "0.75rem", cursor: "pointer" }}>
            {codeMode ? "⏹ Código" : "⌨ Código"}
          </button>
          <span className="top-status"><i />{deviceInfo?.online ? "Online" : "Offline"}</span>
        </header>

        {updateInfo && (
          <div style={{ background: "linear-gradient(135deg,#6366f1,#8b5cf6)", color: "#fff", padding: "8px 16px", fontSize: "0.85rem", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>🚀 Nova versão {updateInfo.version} disponível! {updateInfo.notes}</span>
            <button onClick={() => setUpdateInfo(null)} style={{ background: "transparent", border: "none", color: "#fff", cursor: "pointer", fontSize: "1rem" }}>✕</button>
          </div>
        )}

        {section === "chat" && (
          <div className={`content ${messages.length > 0 ? "has-messages" : ""}`} role="main">
            {messages.length === 0 && !loading && (
              <div className="welcome">
                <span className="eyebrow"><Sparkles size={11} /> NEXORA INTELLIGENCE</span>
                <div className="hero-icon"><BrainCircuit size={34} strokeWidth={1.4} /></div>
                <h1>Suas ideias<br /><span>ganham forma.</span></h1>
                <p>Converse, crie e desenvolva com um motor de IA híbrido que se adapta ao seu dispositivo.</p>

                <div className="cards">
                  <button onClick={() => setInput("Crie um projeto React do zero")}>
                    <Code2 /><b>Criar código</b><small>Estruture uma aplicação</small>
                  </button>
                  <button onClick={() => setInput("Como funciona a computação quântica?")}>
                    <Compass /><b>Explorar ideias</b><small>Entenda conceitos complexos</small>
                  </button>
                  <button onClick={() => setInput("Analise este texto: ...")}>
                    <Wrench /><b>Analisar</b><small>Trabalhe com informações</small>
                  </button>
                </div>

                <div className="module-note">
                  <Bot size={17} />
                  <div><b>Compatibilidade do dispositivo</b><span>Verifique se seu dispositivo suporta os módulos avançados.</span></div>
                </div>
              </div>
            )}

            {messages.length > 0 && (
              <div className="chat-thread" ref={threadRef} aria-live="polite">
                <div className="chat-messages">
                  {messages.map((m, i) => (
                    <div key={i} className={`message-row ${m.role}`} data-message-index={i}>
                      <span className="message-avatar">{m.role === "user" ? <Bot size={15} /> : <BrainCircuit size={15} />}</span>
                      <div className="message-bubble">
                        <div className="message-meta">{m.role === "user" ? "VOCÊ" : "NEXORA"}</div>
                        <div className="message-text">
                          {codeMode ? renderCodeBlocks(m.content) : m.content}
                        </div>
                      </div>
                    </div>
                  ))}
                  {loading && (
                    <div className="message-row assistant">
                      <span className="message-avatar"><BrainCircuit size={15} /></span>
                      <div className="message-bubble">
                        <div className="message-meta">NEXORA</div>
                        <div className="typing-indicator" aria-label="Processando"><span /><span /><span /></div>
                      </div>
                    </div>
                  )}
                  {error && (
                    <div className="chat-error">
                      <strong>Erro:</strong> {error}
                      <span>Verifique sua conexão e tente novamente.</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="composer-area">
              <div className="composer-label">
                <span>NEXORA CAN RESPOND</span>
                <span className="offline"><i />{deviceInfo?.online ? "ONLINE" : "OFFLINE"}</span>
              </div>
              <div className="composer">
                <textarea
                  ref={textareaRef}
                  rows={2}
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      sendMessage();
                    }
                  }}
                  placeholder="Digite sua mensagem..."
                  disabled={loading}
                  aria-label="Mensagem"
                />
                <div className="composer-bottom">
                  <span>Enter para enviar • Shift+Enter para nova linha</span>
                  <button onClick={sendMessage} disabled={!input.trim() || loading} aria-label="Enviar">
                    <ArrowUp size={15} strokeWidth={2.5} />
                  </button>
                </div>
              </div>
              <p className="footnote">NEXORA pode cometer erros. Verifique informações importantes.</p>
            </div>
          </div>
        )}

        {section === "studio" && (
          <div className="content" role="main">
            <div className="welcome">
              <span className="eyebrow"><Code2 size={11} /> STUDIO</span>
              <div className="hero-icon"><Code2 size={34} strokeWidth={1.4} /></div>
              <h1>Crie e edite<br /><span>projetos.</span></h1>
              <p>Workspace de desenvolvimento integrado ao NEXORA.</p>
            </div>
          </div>
        )}

        {section === "research" && (
          <div className="content" role="main">
            <div className="welcome">
              <span className="eyebrow"><Compass size={11} /> PESQUISA</span>
              <div className="hero-icon"><Compass size={34} strokeWidth={1.4} /></div>
              <h1>Explore<br /><span>conhecimento.</span></h1>
              <p>Pesquise e descubra informações com IA.</p>
            </div>
          </div>
        )}

        {section === "tools" && (
          <div className="content" role="main">
            <div className="welcome">
              <span className="eyebrow"><Wrench size={11} /> FERRAMENTAS</span>
              <div className="hero-icon"><Wrench size={34} strokeWidth={1.4} /></div>
              <h1>Ferramentas<br /><span>de análise.</span></h1>
              <p>Verificação de compatibilidade e diagnóstico.</p>
              {deviceInfo && (
                <div style={{ marginTop: 20, padding: 15, background: "#1a1a2e", borderRadius: 12, textAlign: "left" }}>
                  <p style={{ margin: "0 0 8px", fontSize: "0.9rem", color: "#aaa" }}>Dispositivo:</p>
                  <p style={{ margin: 0, fontSize: "0.85rem", color: "#fff" }}>
                    {deviceInfo.platform} • {deviceInfo.logicalCores || "?"} núcleos • {deviceInfo.memoryEstimateGB || "?"} GB RAM
                  </p>
                  {storageInfo && (
                    <p style={{ margin: "4px 0 0", fontSize: "0.85rem", color: "#fff" }}>
                      Armazenamento: {storageInfo.usageGB?.toFixed(1) || "?"} / {storageInfo.quotaGB?.toFixed(1) || "?"} GB
                    </p>
                  )}
                  <button
                    onClick={checkCompatibility}
                    style={{
                      marginTop: 12,
                      padding: "8px 16px",
                      background: "linear-gradient(135deg, #6366f1, #8b5cf6)",
                      border: "none",
                      borderRadius: 8,
                      color: "#fff",
                      cursor: "pointer",
                      fontSize: "0.85rem"
                    }}
                  >
                    Verificar compatibilidade
                  </button>
                  {compatibility && (
                    <div style={{ marginTop: 12, padding: 12, background: "#0b0912", borderRadius: 8 }}>
                      <p style={{ margin: 0, fontSize: "0.85rem", color: "#fff" }}>
                        Status: <strong>{compatibility.level}</strong>
                      </p>
                      {compatibility.score !== null && (
                        <p style={{ margin: "4px 0 0", fontSize: "0.85rem", color: "#aaa" }}>
                          Score: {compatibility.score}/100
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {section === "github" && (
          <div className="content" role="main">
            <div className="welcome">
              <span className="eyebrow"><GitBranch size={11} /> GITHUB</span>
              <div className="hero-icon"><GitBranch size={34} strokeWidth={1.4} /></div>
              <h1>Integração<br /><span>GitHub.</span></h1>
              <p>Gerencie repositórios e arquivos via API.</p>
              {githubToken ? (
                <div style={{ marginTop: 20, padding: 15, background: "#1a1a2e", borderRadius: 12 }}>
                  <p style={{ margin: 0, fontSize: "0.9rem", color: "#aaa" }}>Token configurado</p>
                </div>
              ) : (
                <div style={{ marginTop: 20, padding: 15, background: "#1a1a2e", borderRadius: 12 }}>
                  <p style={{ margin: 0, fontSize: "0.9rem", color: "#aaa" }}>Configure o token nas configurações</p>
                </div>
              )}
            </div>
          </div>
        )}

        {showServerModal && (
          <div className="settings-modal" onClick={() => setShowServerModal(false)}>
            <div className="settings-panel" onClick={e => e.stopPropagation()}>
              <div className="settings-header">
                <h2>Criar servidor NEXORA</h2>
                <button onClick={() => setShowServerModal(false)} aria-label="Fechar"><X size={20} /></button>
              </div>
              <div className="settings-body">
                <p style={{ color: "#aaa", fontSize: "0.9rem" }}>
                  Deseja criar um servidor próprio no seu computador/celular? Ele será criado em uma pasta dedicada.
                </p>
                <label>
                  <span>Nome do servidor</span>
                  <input value={serverName} onChange={e => setServerName(e.target.value)} />
                </label>
                <label>
                  <span>Local</span>
                  <select value={serverLocation} onChange={e => setServerLocation(e.target.value as "dedicated" | "downloads")}>
                    <option value="dedicated">Pasta dedicada (escolher)</option>
                    <option value="downloads">Pasta de Downloads</option>
                  </select>
                </label>
                <button className="save-btn" onClick={createServer}>Criar servidor</button>
                {serverCreatedPath && (
                  <div style={{ marginTop: 10, color: "#4ade80", fontSize: "0.85rem" }}>
                    ✅ Servidor criado em: {serverCreatedPath}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

      </main>

        {showSettings && (
          <div className="settings-modal" onClick={() => setShowSettings(false)}>
            <div className="settings-panel" onClick={e => e.stopPropagation()}>
              <div className="settings-header">
                <h2>Configurações</h2>
                <button onClick={() => setShowSettings(false)} aria-label="Fechar"><X size={20} /></button>
              </div>
              <div className="settings-body">
                <label>
                  <span>Provedor de IA</span>
                  <select value={provider} onChange={e => setProvider(e.target.value)}>
                    {Object.keys(FreeAIEngine.getProviders()).map(p => (
                      <option key={p} value={p}>{FreeAIEngine.getProviders()[p].name}</option>
                    ))}
                  </select>
                  <small>{FreeAIEngine.getProviders()[provider].freeTier}</small>
                </label>

                {!FreeAIEngine.getProviders()[provider].noKeyRequired && (
                  <label>
                    <span>Chave de API</span>
                    <input
                      type="password"
                      value={apiKey}
                      onChange={e => setApiKey(e.target.value)}
                      placeholder="Cole sua chave aqui"
                    />
                    <small>
                      Obtenha em:{" "}
                      <a href={FreeAIEngine.getProviders()[provider].keyUrl} target="_blank" rel="noopener noreferrer">
                        {FreeAIEngine.getProviders()[provider].keyUrl}
                      </a>
                    </small>
                  </label>
                )}

                <label>
                  <span>Modelo (opcional)</span>
                  <select value={model} onChange={e => setModel(e.target.value)}>
                    <option value="">Padrão</option>
                    {FreeAIEngine.getProviders()[provider].models.map(m => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </label>

                {provider === "custom" && (
                  <label>
                    <span>URL do servidor (ex.: http://192.168.1.10:11434/v1)</span>
                    <input
                      type="text"
                      value={baseUrl}
                      onChange={e => setBaseUrl(e.target.value)}
                      placeholder="http://IP:PORTA/v1"
                    />
                  </label>
                )}

                <label>
                  <span>Token GitHub (opcional)</span>
                  <input
                    type="password"
                    value={githubToken}
                    onChange={e => setGithubToken(e.target.value)}
                    placeholder="ghp_... ou github_pat_..."
                  />
                  <small>
                    Para modificar repositórios. Obtenha em:{" "}
                    <a href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noopener noreferrer">
                      github.com/settings
                    </a>
                    . Permissão: "Contents: Read and write"
                  </small>
                </label>

                <button className="save-btn" onClick={saveSettings}>
                  {settingsSaved ? "Salvo! ✓" : "Salvar"}
                </button>

                {!apiKey && (
                  <div className="settings-warning">
                    ⚠️ Configure sua chave de API gratuita para usar a IA.
                    O Groq oferece uso gratuito com limite de requisições.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

      </div>
  );
}
