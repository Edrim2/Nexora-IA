import type {
  AIEngine,
  ChatMessage,
  GenerateOptions,
  GenerateResult
} from "./types.ts";
import { aiFetch, type AiFetchResponse } from "./aiFetch.ts";

/**
 * OpenCodeEngine — provedor "OpenCode (agente)".
 *
 * Diferente de um modelo puro: do outro lado existe um agente completo rodando
 * no servidor do OpenCode, com ferramentas próprias. Cada conversa vira uma
 * sessão (`POST /api/session`), a mensagem é enviada por `/prompt`, espera-se a
 * execução terminar (`/wait`) e a resposta é lida em `/message`.
 *
 * Contrato V2: /api/session, /api/session/{id}/prompt, /wait, /message, /model.
 * O servidor pode rodar no próprio aparelho (127.0.0.1) ou em outro computador.
 */
export const OPENCODE_PROVIDER_ID = "opencode";
export const OPENCODE_DEFAULT_BASE_URL = "http://127.0.0.1:4096";
export const OPENCODE_DEFAULT_TIMEOUT_MS = 300000;

export interface OpenCodeEngineConfig {
  baseUrl?: string;
  token?: string;
  /** Diretório do projeto no servidor (opcional; padrão é o cwd do servidor). */
  directory?: string;
  /** Modelo no formato `providerID/modelID` (opcional). */
  model?: string;
  timeoutMs?: number;
}

interface SessionCreateResponse {
  data?: { id?: unknown };
}

interface SessionMessageInfo {
  id?: unknown;
  type?: unknown;
  text?: unknown;
  content?: unknown;
  outcome?: unknown;
  error?: unknown;
  time?: { created?: unknown };
}

interface MessagesResponse {
  data?: unknown;
}

interface ModelListResponse {
  data?: unknown;
}

function trimSlash(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

function errorMessageFrom(payload: unknown, status: number): string {
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    const message = record.message ?? record.error ?? record._tag;
    if (typeof message === "string" && message.trim()) return message.trim();
    if (message && typeof message === "object") {
      const nested = (message as Record<string, unknown>).message;
      if (typeof nested === "string" && nested.trim()) return nested.trim();
    }
  }
  return `OpenCode respondeu HTTP ${status}.`;
}

function extractAssistantText(messages: readonly SessionMessageInfo[]): string {
  const parts: string[] = [];
  for (const message of messages) {
    if (message.type !== "assistant") continue;
    const content = Array.isArray(message.content) ? message.content : [];
    const texts = content
      .map(item => {
        if (!item || typeof item !== "object") return "";
        const record = item as Record<string, unknown>;
        return record.type === "text" && typeof record.text === "string" ? record.text : "";
      })
      .filter(Boolean);
    if (texts.length > 0) parts.push(texts.join("\n"));
  }
  return parts.join("\n\n").trim();
}

export class OpenCodeEngine implements AIEngine {
  readonly id = OPENCODE_PROVIDER_ID;

  private readonly baseUrl: string;
  private readonly token: string;
  private readonly directory: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  /** chave da conversa -> id da sessão no OpenCode */
  private readonly sessions = new Map<string, string>();
  private readonly seeded = new Set<string>();

  constructor(config: OpenCodeEngineConfig = {}) {
    this.baseUrl = trimSlash(config.baseUrl ?? OPENCODE_DEFAULT_BASE_URL) || OPENCODE_DEFAULT_BASE_URL;
    this.token = (config.token ?? "").trim();
    this.directory = (config.directory ?? "").trim();
    this.model = (config.model ?? "").trim();
    this.timeoutMs = config.timeoutMs ?? OPENCODE_DEFAULT_TIMEOUT_MS;
  }

  private isLocal(): boolean {
    try {
      const host = new URL(this.baseUrl).hostname;
      return host === "127.0.0.1" || host === "localhost" || host === "::1";
    } catch {
      return false;
    }
  }

  async isAvailable(): Promise<boolean> {
    return this.baseUrl.length > 0 && (this.token.length > 0 || this.isLocal());
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json"
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    return headers;
  }

  private async request(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal
  ): Promise<AiFetchResponse> {
    return aiFetch(`${this.baseUrl}${path}`, {
      method,
      headers: this.headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal
    });
  }

  private async requestJson<T>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal
  ): Promise<T> {
    const response = await this.request(method, path, body, signal);
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(errorMessageFrom(payload, response.status));
    return (payload ?? {}) as T;
  }

  private async ensureSession(key: string, signal?: AbortSignal): Promise<string> {
    const existing = this.sessions.get(key);
    if (existing) return existing;

    const body: Record<string, unknown> = { title: `NEXORA · ${key}`.slice(0, 120) };
    if (this.directory) body.location = { directory: this.directory };

    const created = await this.requestJson<SessionCreateResponse>("POST", "/api/session", body, signal);
    const id = typeof created.data?.id === "string" ? created.data.id : "";
    if (!id) throw new Error("OpenCode não retornou o id da sessão.");
    this.sessions.set(key, id);

    if (this.model.includes("/")) {
      const [providerID, ...rest] = this.model.split("/");
      const modelID = rest.join("/");
      if (providerID && modelID) {
        // Falha ao trocar o modelo não impede a conversa; o servidor usa o padrão dele.
        await this.request("POST", `/api/session/${encodeURIComponent(id)}/model`, {
          model: { providerID, id: modelID }
        }, signal).catch(() => undefined);
      }
    }

    return id;
  }

  async generate(prompt: string, options: GenerateOptions): Promise<GenerateResult> {
    const clean = prompt.trim();
    if (!clean) throw new Error("Digite uma mensagem antes de enviar.");
    if (!(await this.isAvailable())) {
      throw new Error("OpenCode: configure a URL do servidor (e o token, se não for local).");
    }

    const key = (options.requestId ?? "principal").slice(0, 80);
    const sessionId = await this.ensureSession(key, options.signal);
    const encoded = encodeURIComponent(sessionId);

    const pieces: string[] = [];
    if (options.systemPrompt?.trim()) pieces.push(options.systemPrompt.trim());
    if (!this.seeded.has(key) && options.history && options.history.length > 0) {
      pieces.push(formatHistory(options.history));
    }
    pieces.push(clean);
    const text = pieces.join("\n\n");
    this.seeded.add(key);

    const sentAt = Date.now();
    await this.requestJson("POST", `/api/session/${encoded}/prompt`, { text }, options.signal);

    try {
      await this.waitForIdle(encoded, options.signal);
    } catch (error) {
      // Cancelou: pede ao servidor para interromper a execução.
      await this.request("POST", `/api/session/${encoded}/interrupt`, undefined).catch(() => undefined);
      throw error;
    }

    const messages = await this.readMessages(encoded, options.signal);
    const turn = messagesAfterPrompt(messages, text, sentAt);

    const idle = [...turn].reverse().find(message => message.type === "idle");
    if (idle?.outcome === "failed") {
      throw new Error(`OpenCode falhou: ${errorMessageFrom(idle.error, 0)}`);
    }
    if (idle?.outcome === "interrupted") {
      throw new DOMException("Execução interrompida.", "AbortError");
    }

    const answer = extractAssistantText(turn);
    if (!answer) {
      const assistantError = turn.find(message => message.type === "assistant" && message.error);
      if (assistantError) throw new Error(`OpenCode falhou: ${errorMessageFrom(assistantError.error, 0)}`);
      throw new Error("OpenCode não retornou uma resposta de texto.");
    }

    return {
      text: answer,
      provider: "cloud",
      model: this.model || "opencode"
    };
  }

  private async waitForIdle(sessionId: string, signal?: AbortSignal): Promise<void> {
    const response = await this.request("POST", `/api/experimental/session/${sessionId}/wait`, undefined, signal);
    if (response.ok) return;
    const payload = await response.json().catch(() => null);
    throw new Error(errorMessageFrom(payload, response.status));
  }

  private async readMessages(sessionId: string, signal?: AbortSignal): Promise<SessionMessageInfo[]> {
    const payload = await this.requestJson<MessagesResponse>("GET", `/api/session/${sessionId}/message`, undefined, signal);
    return Array.isArray(payload.data)
      ? payload.data.filter((item): item is SessionMessageInfo => !!item && typeof item === "object")
      : [];
  }

  async listModels(): Promise<string[]> {
    if (!(await this.isAvailable())) return [];
    try {
      const payload = await this.requestJson<ModelListResponse>("GET", "/api/model");
      const data = Array.isArray(payload.data) ? payload.data : [];
      const ids = data.map(item => {
        if (!item || typeof item !== "object") return "";
        const record = item as Record<string, unknown>;
        const id = typeof record.id === "string" ? record.id : "";
        const provider = typeof record.providerID === "string" ? record.providerID : "";
        return id ? (provider ? `${provider}/${id}` : id) : "";
      }).filter(Boolean);
      return [...new Set(ids)];
    } catch {
      return [];
    }
  }
}

function formatHistory(history: readonly ChatMessage[]): string {
  const lines = history
    .slice(-12)
    .map(message => `${message.role === "assistant" ? "NEXORA" : message.role === "system" ? "SISTEMA" : "USUÁRIO"}: ${message.content.slice(0, 4000)}`);
  return `Histórico recente:\n${lines.join("\n")}`;
}

/** Mensagens geradas depois do nosso prompt (pela posição do texto ou pelo horário). */
function messagesAfterPrompt(
  messages: readonly SessionMessageInfo[],
  sentText: string,
  sentAt: number
): SessionMessageInfo[] {
  const lastUser = [...messages].map(message => message.type).lastIndexOf("user");
  if (lastUser !== -1) return messages.slice(lastUser + 1);

  return messages.filter(message => {
    const created = typeof message.time?.created === "number" ? message.time.created : 0;
    return created >= sentAt - 2000 && message.type !== "user";
  });
}
