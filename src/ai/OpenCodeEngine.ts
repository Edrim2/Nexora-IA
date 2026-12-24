import type {
  AIEngine,
  ChatMessage,
  GenerateOptions,
  GenerateResult,
  PermissionDecision,
  PermissionRequestView
} from "./types.ts";
import { aiFetch, type AiFetchResponse } from "./aiFetch.ts";

/**
 * OpenCodeEngine — provedor "OpenCode (agente)".
 *
 * Diferente de um modelo puro: do outro lado existe um agente completo rodando
 * no servidor do OpenCode, com ferramentas próprias. Cada conversa vira uma
 * sessão (`POST /api/session`), a mensagem é enviada por `/prompt` e a resposta
 * é acompanhada por polling de `/message` (o CapacitorHttp não faz streaming),
 * emitindo ferramentas e texto em tempo real via `onEvent`.
 *
 * Permissões pedidas pelo agente aparecem em `/permission` e podem ser
 * respondidas pela interface (`requestPermission`) ou ficam pendentes.
 *
 * Contrato V2: /api/session, /prompt, /message, /permission, /model.
 */
export const OPENCODE_PROVIDER_ID = "opencode";
export const OPENCODE_DEFAULT_BASE_URL = "http://127.0.0.1:4096";
export const OPENCODE_DEFAULT_TIMEOUT_MS = 300000;
const DEFAULT_POLL_MS = 1200;

export interface OpenCodeEngineConfig {
  baseUrl?: string;
  token?: string;
  /** Usuário para Basic auth (servidores do OpenCode usam usuário + senha). */
  username?: string;
  /** Diretório do projeto no servidor (opcional; padrão é o cwd do servidor). */
  directory?: string;
  /** Modelo no formato `providerID/modelID` (opcional). */
  model?: string;
  timeoutMs?: number;
  pollIntervalMs?: number;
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

interface PermissionListResponse {
  data?: unknown;
}

interface ModelListResponse {
  data?: unknown;
}

interface PermissionRequest {
  id?: unknown;
  action?: unknown;
  resources?: unknown;
  message?: unknown;
}

function base64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  if (typeof btoa === "function") return btoa(binary);
  const BufferCtor = (globalThis as { Buffer?: { from(data: string, encoding: string): { toString(encoding: string): string } } }).Buffer;
  if (BufferCtor) return BufferCtor.from(binary, "binary").toString("base64");
  throw new Error("Base64 indisponível neste ambiente.");
}

function trimSlash(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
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
  return status > 0 ? `OpenCode respondeu HTTP ${status}.` : "OpenCode retornou um erro.";
}

function assistantText(message: SessionMessageInfo): string {
  const content = Array.isArray(message.content) ? message.content : [];
  return content
    .map(item => {
      if (!item || typeof item !== "object") return "";
      const record = item as Record<string, unknown>;
      return record.type === "text" && typeof record.text === "string" ? record.text : "";
    })
    .filter(Boolean)
    .join("\n");
}

function toolNames(message: SessionMessageInfo): Array<{ id: string; name: string }> {
  const content = Array.isArray(message.content) ? message.content : [];
  return content.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    if (record.type !== "tool") return [];
    const id = typeof record.id === "string" ? record.id : `${index}`;
    const name = typeof record.name === "string" ? record.name : "ferramenta";
    return [{ id, name }];
  });
}

export class OpenCodeEngine implements AIEngine {
  readonly id = OPENCODE_PROVIDER_ID;

  private readonly baseUrl: string;
  private readonly token: string;
  private readonly username: string;
  private readonly directory: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly pollMs: number;
  /** chave da conversa -> id da sessão no OpenCode */
  private readonly sessions = new Map<string, string>();
  private readonly seeded = new Set<string>();

  constructor(config: OpenCodeEngineConfig = {}) {
    this.baseUrl = trimSlash(config.baseUrl ?? OPENCODE_DEFAULT_BASE_URL) || OPENCODE_DEFAULT_BASE_URL;
    this.token = (config.token ?? "").trim();
    this.username = (config.username ?? "").trim();
    this.directory = (config.directory ?? "").trim();
    this.model = (config.model ?? "").trim();
    this.timeoutMs = config.timeoutMs ?? OPENCODE_DEFAULT_TIMEOUT_MS;
    this.pollMs = Math.max(1, config.pollIntervalMs ?? DEFAULT_POLL_MS);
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
    if (this.token) {
      // Servidores que exigem usuário/senha usam HTTP Basic; senão, Bearer.
      headers.Authorization = this.username
        ? `Basic ${base64(`${this.username}:${this.token}`)}`
        : `Bearer ${this.token}`;
    }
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

    await this.requestJson("POST", `/api/session/${encoded}/prompt`, { text }, options.signal);

    let turn: SessionMessageInfo[] = [];
    let idle: SessionMessageInfo | undefined;
    try {
      ({ turn, idle } = await this.watch(sessionId, options));
    } catch (error) {
      await this.request("POST", `/api/session/${encoded}/interrupt`, undefined).catch(() => undefined);
      throw error;
    }

    if (idle?.outcome === "failed") {
      throw new Error(`OpenCode falhou: ${errorMessageFrom(idle.error, 0)}`);
    }
    if (idle?.outcome === "interrupted") {
      throw new DOMException("Execução interrompida.", "AbortError");
    }

    const answer = turn.filter(message => message.type === "assistant").map(assistantText).filter(Boolean).join("\n\n").trim();
    if (!answer) {
      const assistantError = turn.find(message => message.type === "assistant" && message.error);
      if (assistantError) throw new Error(`OpenCode falhou: ${errorMessageFrom(assistantError.error, 0)}`);
      throw new Error("OpenCode não retornou uma resposta de texto.");
    }

    return { text: answer, provider: "cloud", model: this.model || "opencode" };
  }

  /** Acompanha a execução por polling, emitindo eventos e tratando permissões. */
  private async watch(
    sessionId: string,
    options: GenerateOptions
  ): Promise<{ turn: SessionMessageInfo[]; idle?: SessionMessageInfo }> {
    const encoded = encodeURIComponent(sessionId);
    const deadline = Date.now() + this.timeoutMs;
    const seenTools = new Set<string>();
    const textLengths = new Map<string, number>();
    const handledPermissions = new Set<string>();
    let pendingPermissions = 0;
    let poll = 0;

    while (Date.now() < deadline) {
      if (options.signal?.aborted) throw new DOMException("Operação cancelada.", "AbortError");
      await sleep(this.pollMs);
      if (options.signal?.aborted) throw new DOMException("Operação cancelada.", "AbortError");

      const messages = await this.readMessages(encoded, options.signal);
      const turn = messagesAfterPrompt(messages);

      for (const message of turn) {
        if (message.type !== "assistant") continue;
        const id = typeof message.id === "string" ? message.id : "assistant";

        for (const tool of toolNames(message)) {
          const toolKey = `${id}:${tool.id}`;
          if (seenTools.has(toolKey)) continue;
          seenTools.add(toolKey);
          options.onEvent?.({ kind: "tool", text: `Ferramenta: ${tool.name}` });
        }

        const full = assistantText(message);
        const previous = textLengths.get(id) ?? 0;
        if (full.length > previous) {
          textLengths.set(id, full.length);
          options.onEvent?.({ kind: "text", text: full.slice(previous) });
        }
      }

      // Permissões pendentes (consulta a cada 2 polls).
      if (poll++ % 2 === 0) {
        const permissions = await this.readPermissions(encoded, options.signal);
        pendingPermissions = permissions.length;
        for (const permission of permissions) {
          const id = typeof permission.id === "string" ? permission.id : "";
          if (!id || handledPermissions.has(id)) continue;
          handledPermissions.add(id);

          const action = typeof permission.action === "string" ? permission.action : "ação";
          const resources = Array.isArray(permission.resources)
            ? permission.resources.filter((item): item is string => typeof item === "string")
            : [];
          const message = typeof permission.message === "string" ? permission.message : undefined;

          options.onEvent?.({
            kind: "permission",
            text: `${action} ${resources.join(" ")}`.trim(),
            requestId: id
          });

          if (options.requestPermission) {
            const view: PermissionRequestView = { id, action, resources, message };
            let decision: PermissionDecision;
            try {
              decision = await options.requestPermission(view);
            } catch {
              decision = "reject";
            }
            if (options.signal?.aborted) throw new DOMException("Operação cancelada.", "AbortError");
            await this.requestJson(
              "POST",
              `/api/session/${encoded}/permission/${encodeURIComponent(id)}/reply`,
              { decision },
              options.signal
            ).catch(() => undefined);
            if (decision !== "reject") pendingPermissions = Math.max(0, pendingPermissions - 1);
          }
        }
      }

      const idle = [...turn].reverse().find(message => message.type === "idle");
      if (idle) return { turn, idle };
    }

    throw new Error(
      pendingPermissions > 0
        ? `OpenCode: tempo esgotado com ${pendingPermissions} permissão(ões) pendente(s). Aprove no OpenCode ou configure as permissões.`
        : "OpenCode: tempo esgotado esperando a resposta."
    );
  }

  private async readMessages(sessionId: string, signal?: AbortSignal): Promise<SessionMessageInfo[]> {
    const payload = await this.requestJson<MessagesResponse>("GET", `/api/session/${sessionId}/message`, undefined, signal);
    return Array.isArray(payload.data)
      ? payload.data.filter((item): item is SessionMessageInfo => !!item && typeof item === "object")
      : [];
  }

  private async readPermissions(sessionId: string, signal?: AbortSignal): Promise<PermissionRequest[]> {
    const response = await this.request("GET", `/api/session/${sessionId}/permission`, undefined, signal);
    if (!response.ok) return [];
    const payload = await response.json().catch(() => null) as PermissionListResponse | null;
    return Array.isArray(payload?.data)
      ? payload.data.filter((item): item is PermissionRequest => !!item && typeof item === "object")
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

/** Ordena cronologicamente: o servidor V2 devolve as mensagens mais novas primeiro. */
export function chronologicalMessages(messages: readonly SessionMessageInfo[]): SessionMessageInfo[] {
  const withTime = messages.every(message =>
    typeof message.time?.created === "number" && Number.isFinite(message.time.created)
  );
  if (withTime) {
    return [...messages].sort((a, b) =>
      (a.time?.created as number) - (b.time?.created as number)
    );
  }
  const types = messages.map(message => message.type);
  const firstAssistant = types.indexOf("assistant");
  const lastUser = types.lastIndexOf("user");
  return firstAssistant !== -1 && firstAssistant < lastUser
    ? [...messages].reverse()
    : [...messages];
}

/** Mensagens geradas depois do último prompt do usuário (em ordem cronológica). */
export function messagesAfterPrompt(messages: readonly SessionMessageInfo[]): SessionMessageInfo[] {
  const ordered = chronologicalMessages(messages);
  const lastUser = ordered.map(message => message.type).lastIndexOf("user");
  return lastUser === -1
    ? ordered.filter(message => message.type !== "user")
    : ordered.slice(lastUser + 1);
}
