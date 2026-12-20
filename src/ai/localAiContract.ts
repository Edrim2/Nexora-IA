/**
 * Contrato único LocalAI (versão 1.0.0).
 *
 * Fonte de verdade compartilhada entre `src/ai/LocalEngine.ts` (Web/TS),
 * `native/android/LocalAIPlugin.kt` (Android nativo) e o servidor local
 * `llama.cpp` (OpenAI-compatible) em `http://127.0.0.1:9931`.
 *
 * Ver `native/android/LocalAIContract.md`.
 */

export const CONTRACT_VERSION = "1.0.0";

export const LOCAL_AI_SERVER = "http://127.0.0.1:9931";
export const LOCAL_AI_PLUGIN_NAME = "LocalAI";

export const MAX_PROMPT_CHARS = 32000;
export const MAX_MESSAGE_CHARS = 32000;
export const MAX_HISTORY_ENTRIES = 100;
export const MAX_SYSTEM_CHARS = 8000;
export const MAX_REQUEST_ID_CHARS = 128;

export const DEFAULT_MAX_TOKENS = 512;
export const MAX_TOKENS = 4096;
export const MIN_TOKENS = 1;

export const DEFAULT_TEMPERATURE = 0.7;
export const MIN_TEMPERATURE = 0;
export const MAX_TEMPERATURE = 2;

export const MESSAGE_ROLES = ["system", "user", "assistant"] as const;
export type LocalAIMessageRole = (typeof MESSAGE_ROLES)[number];

export interface LocalAIMessage {
  role: LocalAIMessageRole;
  content: string;
}

export interface LocalAIGenerateRequest {
  /** Obrigatório. Texto do usuário. */
  prompt: string;
  /** Opcional. Conversa anterior, na ordem cronológica. */
  history?: LocalAIMessage[];
  /** Opcional. 1..4096. Padrão 512. */
  maxTokens?: number;
  /** Opcional. 0..2. Padrão 0.7. */
  temperature?: number;
  /** Opcional. Instrução de sistema adicional, colocada antes do histórico. */
  systemPrompt?: string;
  /** Opcional. Correlação; ecoado na resposta. Nunca usado para autorização. */
  requestId?: string;
}

export interface LocalAIUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface LocalAIGenerateResponse {
  text: string;
  provider: "local";
  engine: string;
  model: string | null;
  requestId: string | null;
  contractVersion: string;
  usage: LocalAIUsage | null;
}

export interface LocalAIStatus {
  available: boolean;
  engine: string;
  model: string | null;
  message: string;
  server: string;
  contractVersion: string;
}

export class LocalAIContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalAIContractError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Valida uma mensagem de chat. Lança `LocalAIContractError`. */
export function validateChatMessage(value: unknown, index = 0): LocalAIMessage {
  if (!isRecord(value)) {
    throw new LocalAIContractError(
      `history[${index}]: entrada deve ser um objeto com role e content.`
    );
  }

  const { role, content } = value;

  if (typeof role !== "string" || !MESSAGE_ROLES.includes(role as LocalAIMessageRole)) {
    throw new LocalAIContractError(
      `history[${index}].role inválido: ${JSON.stringify(role)}. ` +
      `Permitidos: ${MESSAGE_ROLES.join(", ")}.`
    );
  }

  if (typeof content !== "string") {
    throw new LocalAIContractError(
      `history[${index}].content deve ser string.`
    );
  }

  if (content.length > MAX_MESSAGE_CHARS) {
    throw new LocalAIContractError(
      `history[${index}].content excede ${MAX_MESSAGE_CHARS} caracteres.`
    );
  }

  return { role: role as LocalAIMessageRole, content };
}

/** Valida e normaliza `history`. Entradas inválidas são rejeitadas. */
export function sanitizeHistory(value: unknown): LocalAIMessage[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new LocalAIContractError("history deve ser um array.");
  }
  if (value.length > MAX_HISTORY_ENTRIES) {
    throw new LocalAIContractError(
      `history excede ${MAX_HISTORY_ENTRIES} entradas.`
    );
  }
  return value.map((item, index) => validateChatMessage(item, index));
}

function validateMaxTokens(value: unknown): number {
  if (value === undefined || value === null) return DEFAULT_MAX_TOKENS;
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new LocalAIContractError("maxTokens deve ser um inteiro.");
  }
  if (value < MIN_TOKENS || value > MAX_TOKENS) {
    throw new LocalAIContractError(
      `maxTokens deve estar entre ${MIN_TOKENS} e ${MAX_TOKENS}.`
    );
  }
  return value;
}

function validateTemperature(value: unknown): number {
  if (value === undefined || value === null) return DEFAULT_TEMPERATURE;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new LocalAIContractError("temperature deve ser um número.");
  }
  if (value < MIN_TEMPERATURE || value > MAX_TEMPERATURE) {
    throw new LocalAIContractError(
      `temperature deve estar entre ${MIN_TEMPERATURE} e ${MAX_TEMPERATURE}.`
    );
  }
  return value;
}

function validateOptionalString(
  value: unknown,
  field: string,
  maxChars: number
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new LocalAIContractError(`${field} deve ser string.`);
  }
  if (value.length > maxChars) {
    throw new LocalAIContractError(`${field} excede ${maxChars} caracteres.`);
  }
  return value;
}

export interface NormalizedLocalAIRequest {
  prompt: string;
  history: LocalAIMessage[];
  maxTokens: number;
  temperature: number;
  systemPrompt?: string;
  requestId?: string;
  /** Mensagens já montadas para `llama.cpp`. */
  messages: LocalAIMessage[];
}

/**
 * Valida a requisição recebida da Web e monta `messages` para o `llama.cpp`.
 * Nenhum campo ausente é adivinhado; `payload` não é aceito.
 */
export function buildLocalAIRequest(input: unknown): NormalizedLocalAIRequest {
  if (!isRecord(input)) {
    throw new LocalAIContractError("Requisição LocalAI inválida.");
  }

  if (input.prompt === undefined || input.prompt === null) {
    throw new LocalAIContractError(
      "Campo obrigatório ausente: prompt. O campo legado 'payload' não é mais suportado."
    );
  }
  if (typeof input.prompt !== "string") {
    throw new LocalAIContractError("prompt deve ser string.");
  }

  const prompt = input.prompt.trim();
  if (prompt.length === 0) {
    throw new LocalAIContractError("A mensagem está vazia.");
  }
  if (prompt.length > MAX_PROMPT_CHARS) {
    throw new LocalAIContractError(
      `prompt excede ${MAX_PROMPT_CHARS} caracteres.`
    );
  }

  const history = sanitizeHistory(input.history);
  const maxTokens = validateMaxTokens(input.maxTokens);
  const temperature = validateTemperature(input.temperature);
  const systemPrompt = validateOptionalString(
    input.systemPrompt, "systemPrompt", MAX_SYSTEM_CHARS
  );
  const requestId = validateOptionalString(
    input.requestId, "requestId", MAX_REQUEST_ID_CHARS
  );

  const messages: LocalAIMessage[] = [];
  if (systemPrompt && systemPrompt.trim().length > 0) {
    messages.push({ role: "system", content: systemPrompt });
  }
  messages.push(...history);
  messages.push({ role: "user", content: prompt });

  return { prompt, history, maxTokens, temperature, systemPrompt, requestId, messages };
}

/** Corpo OpenAI-compatible para `POST /v1/chat/completions`. */
export function toLlamaCppChatBody(request: NormalizedLocalAIRequest): {
  messages: LocalAIMessage[];
  max_tokens: number;
  temperature: number;
  chat_template_kwargs: { enable_thinking: boolean };
} {
  return {
    messages: request.messages,
    max_tokens: request.maxTokens,
    temperature: request.temperature,
    chat_template_kwargs: { enable_thinking: false }
  };
}

/** Extrai texto de uma resposta `llama.cpp`. Lança se vazio/ inválido. */
export function extractText(response: unknown): string {
  if (!isRecord(response)) {
    throw new LocalAIContractError("Resposta do servidor local inválida.");
  }
  const choices = response.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new LocalAIContractError("O servidor local não retornou nenhuma escolha.");
  }
  const first = choices[0];
  if (!isRecord(first)) {
    throw new LocalAIContractError("Escolha inválida na resposta do servidor local.");
  }
  const message = first.message;
  let content: unknown;
  if (isRecord(message)) content = message.content;
  else if (typeof first.text === "string") content = first.text;
  if (typeof content !== "string") {
    throw new LocalAIContractError("O servidor local não retornou conteúdo de texto.");
  }
  const text = content.trim();
  if (text.length === 0) {
    throw new LocalAIContractError("O servidor local retornou uma resposta vazia.");
  }
  return text;
}

export function extractUsage(response: unknown): LocalAIUsage | null {
  if (!isRecord(response) || !isRecord(response.usage)) return null;
  const { prompt_tokens, completion_tokens, total_tokens } = response.usage;
  if (
    typeof prompt_tokens !== "number" ||
    typeof completion_tokens !== "number" ||
    typeof total_tokens !== "number"
  ) {
    return null;
  }
  return {
    promptTokens: prompt_tokens,
    completionTokens: completion_tokens,
    totalTokens: total_tokens
  };
}

export function extractModel(response: unknown): string | null {
  if (!isRecord(response)) return null;
  return typeof response.model === "string" && response.model.length > 0
    ? response.model
    : null;
}

// ------------------------------------------------------------ velocidade

/** Padrão de tokens para chat: menos tokens = resposta mais rápida. */
export const CHAT_DEFAULT_MAX_TOKENS = 512;

/**
 * Escolhe automaticamente o limite de tokens de saída a partir do tamanho real
 * da conversa: quanto mais linhas/mensagens de entrada, maior o espaço reservado
 * para a resposta. Nunca passa do máximo do contrato (4096).
 */
export function estimateMaxTokens(
  history: ReadonlyArray<{ content: string }>,
  prompt: string,
  options: { min?: number; max?: number; reserve?: number } = {}
): number {
  const min = Math.max(MIN_TOKENS, options.min ?? 256);
  const max = Math.min(MAX_TOKENS, options.max ?? MAX_TOKENS);
  const reserve = Math.max(128, options.reserve ?? 512);

  const chars = history.reduce((total, message) => total + (message.content?.length ?? 0), 0)
    + (prompt?.length ?? 0);
  const inputTokens = Math.ceil(chars / 4);
  const needed = inputTokens + reserve;

  // Arredonda para cima em múltiplos de 64 (mais amigável para os provedores).
  const rounded = Math.ceil(needed / 64) * 64;
  return Math.max(min, Math.min(max, rounded));
}

/** Recorta histórico para reduzir tempo de processamento do prompt. */
export function trimHistory(
  history: LocalAIMessage[],
  maxEntries = 12,
  maxCharsPerMessage = 4000
): LocalAIMessage[] {
  return history
    .slice(-maxEntries)
    .map(message => ({
      role: message.role,
      content: message.content.length > maxCharsPerMessage
        ? message.content.slice(0, maxCharsPerMessage) + "…"
        : message.content
    }));
}
 
