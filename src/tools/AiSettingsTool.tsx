import { useEffect, useState } from "react";
import { Check, RefreshCw, Save } from "lucide-react";

import {
  AI_PROVIDER_OPTIONS,
  createConfiguredCore,
  DEFAULT_AI_SETTINGS,
  getModelForProvider,
  loadAiSettings,
  withModelForProvider,
  type AiProviderId,
  type AiSettings
} from "../ai/aiSettings.ts";
import { useAiSettings } from "../ai/useAiSettings.ts";
import { NEXORA_DEFAULT_BASE_URL, NEXORA_DEFAULT_MODEL } from "../ai/NexoraEngine.ts";
import { GitHubConnector } from "../devintelligence/GitHubConnector.ts";

function providerLabel(id: AiProviderId): string {
  return AI_PROVIDER_OPTIONS.find(option => option.id === id)?.label ?? id;
}

export default function AiSettingsTool() {
  const { settings, replace } = useAiSettings();
  const [draft, setDraft] = useState<AiSettings>(settings);
  const [savedNote, setSavedNote] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [statusOk, setStatusOk] = useState<boolean | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ghBusy, setGhBusy] = useState(false);
  const [ghStatus, setGhStatus] = useState("");
  const [ghOk, setGhOk] = useState<boolean | null>(null);

  useEffect(() => { setDraft(settings); }, [settings]);

  const selectedModel = getModelForProvider(draft, draft.provider);

  function patch(patchValue: Partial<AiSettings>) {
    setDraft(prev => ({ ...prev, ...patchValue }));
    setSavedNote("");
    setError("");
  }

  function setModel(model: string) {
    setDraft(prev => withModelForProvider(prev, prev.provider, model));
    setSavedNote("");
  }

  /** Trocar de provedor aplica na hora (não espera o botão Salvar). */
  function selectProvider(id: AiProviderId) {
    const next = replace({ ...draft, provider: id });
    setDraft(next);
    setSavedNote(`Provedor ativo: ${providerLabel(id)} · modelo ${getModelForProvider(next)}.`);
    setStatusOk(null);
    setStatusNote("");
    setError("");
  }

  async function validateGithubToken() {
    setGhBusy(true);
    setGhStatus("");
    setGhOk(null);
    try {
      const connector = new GitHubConnector({ tokenProvider: () => draft.githubToken.trim() || null });
      const user = await connector.getAuthenticatedUser();
      setGhOk(true);
      setGhStatus(`Conectado como ${user.login}.`);
    } catch (err) {
      setGhOk(false);
      setGhStatus(err instanceof Error ? err.message : "Token inválido.");
    } finally {
      setGhBusy(false);
    }
  }

  async function listModels() {
    setBusy(true);
    setError("");
    setStatusNote("");
    try {
      const core = createConfiguredCore(draft);
      const found = await core.listModels(draft.provider);
      setModels(found.length > 0 ? found : [selectedModel]);
      setStatusNote(found.length > 0
        ? `${found.length} modelo(s) disponível(is): ${found.join(", ")}`
        : "O provedor não listou modelos. A lista pode estar vazia.");
      setStatusOk(found.length > 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao listar modelos.");
      setStatusOk(false);
    } finally {
      setBusy(false);
    }
  }

  async function testConnection() {
    setBusy(true);
    setError("");
    setStatusNote("");
    try {
      const core = createConfiguredCore(draft);
      const engines = await core.listEngines();
      const engine = engines.find(item => item.id === draft.provider);
      if (!engine) {
        setStatusOk(false);
        setStatusNote("Provedor desconhecido.");
        return;
      }
      if (!engine.available) {
        setStatusOk(false);
        setStatusNote("Provedor não configurado: verifique endpoint/chave/token acima.");
        return;
      }
      const found = await core.listModels(draft.provider);
      setModels(found);
      if (draft.provider === "copilot" && found.length === 0) {
        setStatusOk(false);
        setStatusNote("O Copilot não listou modelos. Verifique se o token tem acesso ao Copilot.");
        return;
      }
      setStatusOk(true);
      setStatusNote(`Conexão OK · ${engine.label} · modelo ${selectedModel}.`);
    } catch (err) {
      setStatusOk(false);
      setError(err instanceof Error ? err.message : "Falha no teste de conexão.");
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const next = providerSettings(draft, draft.provider, selectedModel);
    const saved = replace(next);
    setDraft(saved);

    // Confere se realmente foi gravado no armazenamento do aparelho.
    const persisted = loadAiSettings();
    const lost = (Object.keys(next) as Array<keyof AiSettings>)
      .filter(key => JSON.stringify(persisted[key]) !== JSON.stringify(next[key]));

    setSavedNote(lost.length === 0
      ? `Salvo. Provedor ativo: ${providerLabel(saved.provider)} · modelo ${getModelForProvider(saved)}.`
      : `ATENÇÃO: não foi possível gravar no armazenamento do aparelho (espaço cheio?). ` +
        `O provedor funciona nesta sessão, mas ${lost.join(", ")} pode se perder ao fechar o app.`);
    setStatusOk(null);
    setStatusNote("");
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <b>Provedor e modelo de IA</b>
        <small className="muted">NEXORA próprio por padrão</small>
      </div>

      <div className="stat-grid">
        <div className="stat"><span>Provedor ativo</span><b>{providerLabel(settings.provider)}</b></div>
        <div className="stat"><span>Modelo ativo</span><b>{getModelForProvider(settings)}</b></div>
      </div>

      <div className="field">
        <span>Provedor de IA</span>
        <div className="provider-options">
          {AI_PROVIDER_OPTIONS.map(option => (
            <button
              key={option.id}
              type="button"
              className={`provider-option ${draft.provider === option.id ? "active" : ""}`}
              onClick={() => selectProvider(option.id)}
            >
              <b>{option.label}</b>
              <small>{option.id === "nexora" ? "Modelo próprio" : option.id === "copilot" ? "Token GitHub" : "API /api/chat"}</small>
            </button>
          ))}
        </div>
      </div>
      <p className="muted small">
        {AI_PROVIDER_OPTIONS.find(option => option.id === draft.provider)?.description}
      </p>

      <label className="field">Token do GitHub (para a IA importar/enviar repositórios)
        <input
          type="password"
          value={draft.githubToken}
          onChange={event => { patch({ githubToken: event.target.value }); setGhStatus(""); setGhOk(null); }}
          placeholder="github_pat_... (opcional)"
          autoComplete="off"
        />
      </label>
      <div className="row">
        <button
          type="button"
          className="small"
          onClick={() => void validateGithubToken()}
          disabled={ghBusy || !draft.githubToken.trim()}
        >
          <Check size={12} /> {ghBusy ? "Validando..." : "Validar token"}
        </button>
        <button
          type="button"
          className="small"
          onClick={() => window.open("https://github.com/settings/tokens?type=beta", "_blank", "noopener")}
        >
          Criar token no GitHub
        </button>
        {ghStatus && <span className={ghOk ? "ok-note" : "warn-note"}>{ghStatus}</span>}
      </div>
      <p className="muted small">
        Permissões: Metadata read (obrigatória) e Contents read para importar;
        Contents write + Pull requests write para enviar e abrir PR.
      </p>

      <label className="check" style={{ marginTop: 8 }}>
        <input
          type="checkbox"
          checked={draft.terminalAutonomy}
          onChange={e => patch({ terminalAutonomy: e.target.checked })}
        />
        Autonomia total do terminal (IA executa comandos sem pedir permissão)
      </label>
      <p className="muted small">
        Quando ligado, a IA pode importar repositório e executar comandos no terminal Linux embutido automaticamente.
        Enviar commits ao GitHub continua sendo uma ação separada, no painel de missões do Terminal.
      </p>

      {draft.provider === "nexora" && (
        <>
          <label className="field">Endpoint do provedor NEXORA
            <input
              value={draft.nexoraBaseUrl}
              onChange={event => patch({ nexoraBaseUrl: event.target.value })}
              placeholder={NEXORA_DEFAULT_BASE_URL}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="field">Chave da API NEXORA
            <input
              type="password"
              value={draft.nexoraApiKey}
              onChange={event => patch({ nexoraApiKey: event.target.value })}
              placeholder="nxr_..."
              autoComplete="off"
            />
          </label>
          <label className="field">Modelo próprio da NEXORA
            <input
              list="nexora-ai-models"
              value={draft.nexoraModel}
              onChange={event => setModel(event.target.value)}
              placeholder={NEXORA_DEFAULT_MODEL}
              spellCheck={false}
            />
          </label>
          <p className="muted small">
            Para usar o nexora-1 de verdade, publique o gateway NEXORA CORE (Cloudflare Workers AI ou VPS/Docker)
            e aponte o endpoint acima para ele. O passo a passo está em server/README.md no repositório Nexora-IA.
            Sem gateway publicado, o provedor NEXORA não responde e você pode usar GitHub Copilot ou OpenCode.
          </p>
        </>
      )}

      {draft.provider === "copilot" && (
        <>
          <label className="field">Token do GitHub (acesso ao Copilot)
            <input
              type="password"
              value={draft.copilotToken}
              onChange={event => patch({ copilotToken: event.target.value })}
              placeholder="github_pat_... ou gho_..."
              autoComplete="off"
            />
          </label>
          <label className="field">Modelo do Copilot
            <input
              list="nexora-ai-models"
              value={draft.copilotModel}
              onChange={event => setModel(event.target.value)}
              placeholder="gpt-4o"
              spellCheck={false}
            />
          </label>
          <p className="muted small">
            Usa a API do GitHub Copilot (<code>api.githubcopilot.com</code>). O antigo GitHub Models
            foi descontinuado em 30/07/2026. Use um token OAuth do GitHub (<code>gho_</code>/<code>ghu_</code>)
            ou um fine-grained PAT (<code>github_pat_...</code>) com a permissão <b>Copilot Requests</b>.
            Tokens clássicos (<code>ghp_...</code>) não são aceitos.
          </p>
        </>
      )}

      {draft.provider === "opencode" && (
        <>
          <label className="field">URL do servidor OpenCode
            <input
              value={draft.opencodeBaseUrl}
              onChange={event => patch({ opencodeBaseUrl: event.target.value })}
              placeholder="http://127.0.0.1:4096"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="field">Usuário (só se o servidor exigir)
            <input
              value={draft.opencodeUsername}
              onChange={event => patch({ opencodeUsername: event.target.value })}
              placeholder="ex.: opencode"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="field">Token/senha do servidor (opcional se for local)
            <input
              type="password"
              value={draft.opencodeToken}
              onChange={event => patch({ opencodeToken: event.target.value })}
              placeholder="token ou senha"
              autoComplete="off"
            />
          </label>
          <label className="field">Diretório do projeto no servidor (opcional)
            <input
              value={draft.opencodeDirectory}
              onChange={event => patch({ opencodeDirectory: event.target.value })}
              placeholder="/caminho/do/repositorio"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="field">Modelo do agente (providerID/modelID, opcional)
            <input
              list="nexora-ai-models"
              value={draft.opencodeModel}
              onChange={event => setModel(event.target.value)}
              placeholder="ex.: github-copilot/gpt-4o"
              spellCheck={false}
            />
          </label>
          <p className="muted small">
            Conecta ao servidor do OpenCode (o seu fork). Ele precisa estar rodando e acessível
            (127.0.0.1 no celular ou HTTPS na VPS). Cada conversa vira uma sessão lá e o agente
            executa com as ferramentas dele.
          </p>
        </>
      )}

      {draft.provider === "custom" && (
        <>
          <label className="field">URL do servidor próprio
            <input
              value={draft.customBaseUrl}
              onChange={event => patch({ customBaseUrl: event.target.value })}
              placeholder="https://seu-servidor.exemplo"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="field">Chave do servidor (opcional)
            <input
              type="password"
              value={draft.customApiKey}
              onChange={event => patch({ customApiKey: event.target.value })}
              placeholder="opcional"
              autoComplete="off"
            />
          </label>
          <label className="field">Modelo no servidor
            <input
              list="nexora-ai-models"
              value={draft.customModel}
              onChange={event => setModel(event.target.value)}
              placeholder={NEXORA_DEFAULT_MODEL}
              spellCheck={false}
            />
          </label>
        </>
      )}

      <datalist id="nexora-ai-models">
        {[...new Set([selectedModel, NEXORA_DEFAULT_MODEL, ...models])].filter(Boolean).map(model => (
          <option key={model} value={model} />
        ))}
      </datalist>

      <details className="budget-panel">
        <summary>Modelos por papel (potência máxima)</summary>
        <p className="muted small">
          Deixe vazio para usar o provedor e modelo padrão. Dá para colocar o modelo mais forte
          no planejador e no revisor, e um modelo rápido de código no executor.
        </p>
        {([
          ["plan", "Planejador", "planProvider", "planModel"],
          ["coder", "Executor de código", "coderProvider", "coderModel"],
          ["reviewer", "Revisor da entrega", "reviewerProvider", "reviewerModel"]
        ] as const).map(([role, label, providerKey, modelKey]) => (
          <div className="role-block" key={role}>
            <b className="small">{label}</b>
            <label className="field">Provedor
              <select
                value={draft.roles[providerKey]}
                onChange={event => patch({
                  roles: { ...draft.roles, [providerKey]: event.target.value }
                })}
              >
                <option value="">Padrão ({draft.provider})</option>
                {AI_PROVIDER_OPTIONS.map(option => (
                  <option key={option.id} value={option.id}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="field">Modelo
              <input
                value={draft.roles[modelKey]}
                onChange={event => patch({
                  roles: { ...draft.roles, [modelKey]: event.target.value }
                })}
                placeholder="Vazio = modelo do provedor"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
          </div>
        ))}
      </details>

      <details className="budget-panel">
        <summary>Orçamento de raciocínio e contexto</summary>
        <p className="muted small">
          Quanto a NEXORA pode pensar e ver de cada vez. Valores maiores ajudam em código
          extenso, mas consomem mais do limite do provedor.
        </p>
        {([
          ["chatReserveTokens", "Reserva do chat (tokens)", 256, 2048, 64],
          ["planMaxTokens", "Plano da missão (tokens)", 150, 2000, 50],
          ["codeMaxTokens", "Passo de código (tokens)", 512, 16000, 256],
          ["reviewMaxTokens", "Revisão da entrega (tokens)", 300, 3000, 100],
          ["contextChars", "Contexto do projeto (caracteres)", 4000, 48000, 2000],
          ["outputChars", "Saída de cada comando (caracteres)", 3000, 24000, 1000]
        ] as const).map(([key, label, min, max, step]) => (
          <label className="field" key={key}>
            {label}: {draft.budgets[key]}
            <input
              type="range"
              min={min}
              max={max}
              step={step}
              value={draft.budgets[key]}
              onChange={event => patch({
                budgets: { ...draft.budgets, [key]: Number(event.target.value) }
              })}
            />
          </label>
        ))}
      </details>

      <div className="row">
        <button className="primary small" onClick={save}><Save size={12} /> Salvar configurações</button>
        <button className="small" disabled={busy} onClick={listModels}><RefreshCw size={12} /> Listar modelos</button>
        <button className="small" disabled={busy} onClick={testConnection}><Check size={12} /> Testar conexão</button>
        <button
          className="small"
          disabled={busy}
          onClick={() => { setDraft({ ...DEFAULT_AI_SETTINGS }); setModels([]); setSavedNote(""); setError(""); }}
        >
          Restaurar padrão
        </button>
      </div>

      {savedNote && <p className="ok-note">{savedNote}</p>}
      {statusNote && (
        <p className={statusOk ? "ok-note" : "muted small"}>{statusNote}</p>
      )}
      {error && <div className="chat-error" role="alert"><b>Erro</b><span>{error}</span></div>}

      <p className="muted small">
        O provedor <b>NEXORA</b> usa o endpoint e a chave configurados aqui e o modelo próprio
        {" "}<code>nexora-1</code> por padrão. O antigo modo local (<code>llama.cpp</code> no aparelho)
        foi removido porque travava e era lento; a inferência roda no provedor escolhido.
        Sem provedor configurado/disponível, nenhuma resposta é simulada.
      </p>
    </div>
  );
}

function providerSettings(settings: AiSettings, provider: AiProviderId, model: string): AiSettings {
  return withModelForProvider({ ...settings, provider }, provider, model);
}
