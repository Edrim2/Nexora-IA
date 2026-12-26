import type {
  AIEngine,
  ChatMessage,
  GenerateOptions,
  GenerateResult,
  MessageRole
} from "./types.ts";
import { buildUserContent, type UserContentPart } from "./images.ts";
import { aiFetch, type AiFetchResponse } from "./aiFetch.ts";
import { streamChatCompletion } from "./streaming.ts";

/**
 * CopilotEngine — provedor GitHub Copilot (API OpenAI-compatible).
 *
 * - Base: `https://api.githubcopilot.com` (ou o endpoint devolvido no token
 *   exchange para contas Business/Enterprise).
 * - Auth: `Authorization: Bearer <token do GitHub>`. O token pode ser um OAuth
 *   token do GitHub com Copilot (`gho_`/`ghu_`) ou um fine-grained PAT com
 *   permissão de Copilot (`github_pat_`). Tokens que exigem troca usam
 *   `GET https://api.github.com/copilot_internal/v2/token`.
 * - O antigo GitHub Models (`models.github.ai`) foi descontinuado pelo GitHub
 *   em 30/07/2026 e não é mais usado.
 * - Modelo padrão: `gpt-4o`. Pode ser sobrescrito via `options.model`.
 */
export const COPILOT_DEFAULT_BASE_URL = "https://api.githubcopilot.com";
export const COPILOT_DEFAULT_MODEL = "gpt-4o";
export const COPILOT_TOKEN_EXCHANGE_URL = "https://api.github.com/copilot_internal/v2/token";
export const COPILOT_INTEGRATION_ID = "copilot-developer-cli";

/**
 * Identidade para fine-grained PATs (`github_pat_`): o Copilot CLI.
 * O PAT só é aceito pela API quando o cliente se apresenta como Copilot CLI
 * (`Editor-Version`/`User-Agent: copilot/<versão>` + `copilot-developer-cli`);
 * a identidade do VS Code é recusada com HTTP 400
 * "Personal Access Tokens are not supported for this endpoint".
 */
const PAT_CLI_IDENTITY = "copilot/1.0.99";
/** Identidade de OAuth/sessão (`gho_`, `ghu_`, `tid=`): VS Code. */
const VSCODE_EDITOR_VERSION = "vscode/1.145.2";
const VSCODE_EDITOR_PLUGIN_VERSION = "copilot-chat/0.73.0";
const VSCODE_USER_AGENT = "GitHubCopilotChat/0.73.0";
const VSCODE_INTEGRATION_ID = "vscode-chat";
/** Versão da API do Copilot (`api.githubcopilot.com`). */
const COPILOT_API_VERSION = "2026-08-01";
const SESSION_MARGIN_MS = 60_000;
const DEFAULT_SESSION_LIFETIME_MS = 20 * 60_000;

export interface CopilotEngineConfig {
  baseUrl?: string;
  token?: string;
  model?: string;
}

interface CopilotResponse {
  text?: unknown;
  model?: unknown;
  error?: string | { message?: unknown; code?: unknown };
  message?: unknown;
  choices?: Array<{
    message?: {
      content?: unknown;
    };
  }>;
}

interface CopilotTokenResponse {
  token?: unknown;
  expires_at?: unknown;
  endpoints?: {
    api?: unknown;
  };
}

interface CopilotSession {
  token: string;
  baseUrl: string;
  expiresAt: number;
}

interface ModelsPayload {
  data?: unknown;
  models?: unknown;
}

function trimSlash(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

function isCopilotSessionToken(token: string): boolean {
  return token.startsWith("tid=");
}

function isPatToken(token: string): boolean {
  return token.startsWith("github_pat_") || token.startsWith("ghp_");
}

function normalizeEndpoint(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    const allowed = host === "githubcopilot.com" ||
      host.endsWith(".githubcopilot.com") ||
      host.endsWith(".ghe.com");
    return allowed ? trimSlash(parsed.origin) : null;
  } catch {
    return null;
  }
}

function apiHeaders(token: string): Record<string, string> {
  const base: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": COPILOT_API_VERSION,
    "Openai-Intent": "conversation-edits",
    "x-initiator": "user"
  };

  if (isPatToken(token)) {
    // Fine-grained PAT precisa da identidade completa do Copilot CLI.
    return {
      ...base,
      "Copilot-Integration-Id": COPILOT_INTEGRATION_ID,
      "Editor-Version": PAT_CLI_IDENTITY,
      "User-Agent": PAT_CLI_IDENTITY
    };
  }

  return {
    ...base,
    "Copilot-Integration-Id": VSCODE_INTEGRATION_ID,
    "Editor-Version": VSCODE_EDITOR_VERSION,
    "Editor-Plugin-Version": VSCODE_EDITOR_PLUGIN_VERSION,
    "User-Agent": VSCODE_USER_AGENT
  };
}

function exchangeHeaders(token: string): Record<string, string> {
  return {
    Accept: "application/json",
    Authorization: `token ${token}`,
    "User-Agent": VSCODE_USER_AGENT,
    "X-GitHub-Api-Version": "2025-04-01",
    "Editor-Version": VSCODE_EDITOR_VERSION,
    "Editor-Plugin-Version": VSCODE_EDITOR_PLUGIN_VERSION
  };
}

function errorText(payload: unknown): string {
  if (typeof payload === "string" && payload.trim()) return payload.trim();
  if (!payload || typeof payload !== "object") return "";
  const record = payload as Record<string, unknown>;
  const direct = record.message ?? record.error;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  if (direct && typeof direct === "object") {
    const message = (direct as Record<string, unknown>).message;
    if (typeof message === "string" && message.trim()) return message.trim();
    const code = (direct as Record<string, unknown>).code;
    if (typeof code === "string" && code.trim()) return code.trim();
  }
  return "";
}

async function responseDetail(response: AiFetchResponse): Promise<string> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const fromJson = errorText(payload);
  if (fromJson) return fromJson.slice(0, 300);
  try {
    const text = (await response.text()).trim();
    return text.slice(0, 300);
  } catch {
    return "";
  }
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  const parts = content
    .map(part => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object") {
        const text = (part as Record<string, unknown>).text;
        if (typeof text === "string") return text;
      }
      return "";
    })
    .join("");
  return parts.trim();
}

export class CopilotEngine implements AIEngine {
  readonly id = "copilot" as const;
  private readonly defaultBaseUrl: string;
  private readonly token: string | null;
  private readonly model: string;
  private session: CopilotSession | null = null;

  constructor(config: CopilotEngineConfig = {}) {
    this.defaultBaseUrl = trimSlash(config.baseUrl ?? COPILOT_DEFAULT_BASE_URL) || COPILOT_DEFAULT_BASE_URL;
    this.token = (config.token ?? "").trim() || null;
    this.model = (config.model ?? "").trim() || COPILOT_DEFAULT_MODEL;
  }

  async isAvailable(): Promise<boolean> {
    return !!this.token;
  }

  private cachedSession(): CopilotSession | null {
    if (!this.session) return null;
    if (this.session.expiresAt <= Date.now() + SESSION_MARGIN_MS) {
      this.session = null;
      return null;
    }
    return this.session;
  }

  private async exchangeToken(signal?: AbortSignal): Promise<CopilotSession | null> {
    // PAT é usado direto como bearer (o endpoint de exchange não aceita PAT).
    if (!this.token || isCopilotSessionToken(this.token) || isPatToken(this.token)) return null;

    const response = await aiFetch(COPILOT_TOKEN_EXCHANGE_URL, {
      method: "GET",
      headers: exchangeHeaders(this.token),
      signal
    });
    if (!response.ok) return null;

    let payload: CopilotTokenResponse | null = null;
    try {
      payload = await response.json() as CopilotTokenResponse | null;
    } catch {
      payload = null;
    }
    const exchanged = typeof payload?.token === "string" ? payload.token.trim() : "";
    if (!exchanged) return null;

    const expiresAt = typeof payload?.expires_at === "number" &&
      Number.isFinite(payload.expires_at) && payload.expires_at > 0
      ? payload.expires_at * 1000
      : Date.now() + DEFAULT_SESSION_LIFETIME_MS;
    const baseUrl = normalizeEndpoint(payload?.endpoints?.api) ?? this.defaultBaseUrl;
    this.session = { token: exchanged, baseUrl, expiresAt };
    return this.session;
  }

  private async postCompletion(
    baseUrl: string,
    token: string,
    body: string,
    signal?: AbortSignal
  ): Promise<AiFetchResponse> {
    return aiFetch(`${trimSlash(baseUrl)}/chat/completions`, {
      method: "POST",
      headers: apiHeaders(token),
      body,
      signal
    });
  }

  private async getModels(baseUrl: string, token: string, signal?: AbortSignal): Promise<AiFetchResponse> {
    return aiFetch(`${trimSlash(baseUrl)}/models`, {
      method: "GET",
      headers: apiHeaders(token),
      signal
    });
  }

  async generate(
    prompt: string,
    options: GenerateOptions
  ): Promise<GenerateResult> {
    if (!this.token) throw new Error("GitHub Copilot: token do GitHub não configurado.");

    const message = prompt.trim();
    if (!message) throw new Error("Digite uma mensagem antes de enviar.");

    const messages: Array<{ role: MessageRole; content: string | UserContentPart[] }> = [];
    const systemPrompt = options.systemPrompt?.trim();
    if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
    messages.push(...(options.history ?? []));
    messages.push({ role: "user", content: buildUserContent(message, options.images) });

    const model = (options.model ?? "").trim() || this.model;
    const payload = {
      model,
      messages,
      max_tokens: options.maxTokens ?? 512,
      temperature: options.temperature ?? 0.7
    };
    const body = JSON.stringify(payload);

    const cached = this.cachedSession();
    let baseUrl = cached?.baseUrl ?? this.defaultBaseUrl;
    let token = cached?.token ?? this.token;

    // Streaming quando o ambiente permite.
    if (options.onToken) {
      try {
        const streamed = await streamChatCompletion({
          url: `${trimSlash(baseUrl)}/chat/completions`,
          headers: apiHeaders(token),
          payload,
          onToken: options.onToken,
          signal: options.signal
        });
        if (streamed.text.trim()) {
          return { text: streamed.text.trim(), provider: "cloud", model: streamed.model ?? model };
        }
      } catch {
        // Cai no modo normal (ex.: CORS no WebView do Android).
      }
    }

    let response = await this.postCompletion(baseUrl, token, body, options.signal);

    if (response.status === 401 || response.status === 403) {
      // Sessão em cache pode ter sido revogada: volta ao token original.
      if (cached) {
        this.session = null;
        baseUrl = this.defaultBaseUrl;
        token = this.token;
        response = await this.postCompletion(baseUrl, token, body, options.signal);
      }

      // Tokens que exigem exchange (ex.: OAuth do Copilot) ganham uma segunda chance.
      if ((response.status === 401 || response.status === 403) && !isCopilotSessionToken(token)) {
        const exchanged = await this.exchangeToken(options.signal);
        if (exchanged) {
          baseUrl = exchanged.baseUrl;
          token = exchanged.token;
          response = await this.postCompletion(baseUrl, token, body, options.signal);
        }
      }
    }

    if (!response.ok) {
      const detail = await responseDetail(response);
      const suffix = detail ? ` Detalhe: ${detail}` : "";
      const patHint = token.startsWith("ghp_")
        ? " Tokens clássicos (ghp_) não são aceitos pelo Copilot: use um fine-grained PAT (github_pat_...) com permissão Copilot Requests ou um token OAuth do GitHub (gho_/ghu_)."
        : token.startsWith("github_pat_")
          ? " Verifique se o fine-grained PAT tem a permissão Copilot Requests e se a conta tem acesso ao Copilot."
          : "";
      if (response.status === 401) {
        throw new Error(`GitHub Copilot: token inválido ou sem permissão (HTTP 401).${patHint}${suffix}`);
      }
      if (response.status === 403) {
        throw new Error(
          `GitHub Copilot: acesso negado (HTTP 403). Verifique se o token tem acesso ao Copilot.${patHint}${suffix}`
        );
      }
      if (response.status === 410) {
        throw new Error("GitHub Copilot: endpoint indisponível (HTTP 410). Use a API do Copilot, não o antigo GitHub Models.");
      }
      const hint = /personal access token/i.test(detail) ? patHint : "";
      throw new Error(detail
        ? `GitHub Copilot respondeu com HTTP ${response.status}: ${detail}${hint}`
        : `GitHub Copilot respondeu com HTTP ${response.status}.${hint}`);
    }

    let data: CopilotResponse | null = null;
    try {
      data = await response.json() as CopilotResponse | null;
    } catch {
      data = null;
    }
    if (!data) throw new Error("GitHub Copilot não retornou uma resposta válida.");
    if (data.error) {
      const detail = errorText(data);
      throw new Error(detail
        ? `GitHub Copilot: ${detail}`
        : "GitHub Copilot retornou um erro.");
    }

    const text = contentToText(data.choices?.[0]?.message?.content) ||
      contentToText(data.text);
    if (!text) throw new Error("GitHub Copilot não retornou uma resposta válida.");

    return {
      text,
      provider: "cloud",
      model: typeof data.model === "string" && data.model.trim()
        ? data.model.trim()
        : model
    };
  }

  async listModels(options: { signal?: AbortSignal } = {}): Promise<string[]> {
    if (!this.token) return [];

    const cached = this.cachedSession();
    let baseUrl = cached?.baseUrl ?? this.defaultBaseUrl;
    let token = cached?.token ?? this.token;
    let response = await this.getModels(baseUrl, token, options.signal);

    if (response.status === 401 || response.status === 403) {
      if (cached) {
        this.session = null;
        baseUrl = this.defaultBaseUrl;
        token = this.token;
        response = await this.getModels(baseUrl, token, options.signal);
      }
      if ((response.status === 401 || response.status === 403) && !isCopilotSessionToken(token)) {
        const exchanged = await this.exchangeToken(options.signal);
        if (exchanged) {
          baseUrl = exchanged.baseUrl;
          token = exchanged.token;
          response = await this.getModels(baseUrl, token, options.signal);
        }
      }
    }

    if (!response.ok) return [];

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    const entries: unknown[] = Array.isArray(payload)
      ? payload
      : payload && typeof payload === "object"
        ? (() => {
            const record = payload as ModelsPayload;
            if (Array.isArray(record.data)) return record.data;
            if (Array.isArray(record.models)) return record.models;
            return [];
          })()
        : [];

    const ids = entries
      .map(entry => {
        if (typeof entry === "string") return entry.trim();
        if (entry && typeof entry === "object") {
          const record = entry as Record<string, unknown>;
          const id = record.id ?? record.name;
          if (typeof id === "string") return id.trim();
        }
        return "";
      })
      .filter(id => id.length > 0);

    return [...new Set(ids)];
  }
}
