export type MessageRole = "system" | "user" | "assistant";

export interface ChatMessage {
  role: MessageRole;
  content: string;
}

/** Imagem anexada pelo usuário para o modelo analisar (somente no turno atual). */
export interface ChatImageAttachment {
  name: string;
  mimeType: string;
  /** data URL (ex.: data:image/png;base64,...). Nunca persistida no histórico. */
  dataUrl: string;
  sizeBytes?: number;
}

export type EngineMode = "auto" | "local" | "cloud";

/** Atualização ao vivo de um agente (ex.: OpenCode). */
export interface GenerateEvent {
  kind: "status" | "tool" | "text" | "permission";
  text: string;
  requestId?: string;
}

export type PermissionDecision = "once" | "always" | "reject";

export interface PermissionRequestView {
  id: string;
  action: string;
  resources: string[];
  message?: string;
}

export interface GenerateOptions {
  history: ChatMessage[];
  signal?: AbortSignal;
  /** Imagens do turno atual (modelos com visão recebem como image_url). */
  images?: ChatImageAttachment[];
  /** LocalAI v1.0.0: 1..4096, padrão 512. */
  maxTokens?: number;
  /** LocalAI v1.0.0: 0..2, padrão 0.7. */
  temperature?: number;
  /** LocalAI v1.0.0: instrução de sistema adicional. */
  systemPrompt?: string;
  /** LocalAI v1.0.0: correlação, ecoada na resposta. */
  requestId?: string;
  /** Modelo solicitado no provedor (ex.: GitHub Copilot). */
  model?: string;
  /** Recebe atualizações ao vivo quando o provedor é um agente. */
  onEvent?: (event: GenerateEvent) => void;
  /** Recebe o texto em pedaços (streaming) quando o provedor permite. */
  onToken?: (delta: string) => void;
  /** Decide permissões pedidas pelo agente; sem ele, só avisa. */
  requestPermission?: (request: PermissionRequestView) => Promise<PermissionDecision>;
}

export interface GenerateResult {
  text: string;
  provider: "local" | "cloud" | "nexora";
  /** Nome real do modelo informado pelo servidor, ou `null`/ausente. Nunca inventado. */
  model?: string | null;
}

export interface AIEngine {
  readonly id: "local" | "cloud" | string;
  isAvailable(): Promise<boolean>;
  generate(
    prompt: string,
    options: GenerateOptions
  ): Promise<GenerateResult>;
  /** Modelos disponíveis no provedor. Opcional; quando ausente, o provedor não lista. */
  listModels?: (options?: { signal?: AbortSignal }) => Promise<string[]>;
}

export class EngineUnavailableError extends Error {
  constructor(engine: string) {
    super(`O provedor ${engine} não está disponível.`);
    this.name = "EngineUnavailableError";
  }
}
