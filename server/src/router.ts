
import {
  generateCloudResponse,
  generateCloudStream,
  generateWorkersAiResponse,
  hasUpstream,
  WORKERS_AI_DEFAULT_MODEL,
  type CoreMessage,
  type ProviderEnv
} from "./providers.ts";
import { checkRateLimit, type CoreDatabase } from "./limits.ts";

export interface CoreEnv extends ProviderEnv {
  CORE_VERSION?: string;
  /** Chave exigida por `/v1/*` (Authorization: Bearer <chave>). */
  NEXORA_API_KEY?: string;
  /** Nome público do modelo próprio (padrão `nexora-1`). */
  NEXORA_MODEL?: string;
  /** Modelo real no upstream compatível com OpenAI (fallback: CLOUD_MODEL). */
  NEXORA_UPSTREAM_MODEL?: string;
  /** Banco D1 para rate limit (opcional; sem ele não há limite). */
  DB?: CoreDatabase;
  /** Requisições permitidas por minuto por IP (padrão 30). */
  RATE_LIMIT?: string;
  /** Origens permitidas no CORS, separadas por vírgula (vazio = *). */
  ALLOWED_ORIGINS?: string;
}

const NEXORA_DEFAULT_MODEL = "nexora-1";
const MAX_MESSAGES = 100;
const MAX_MESSAGE_CHARS = 32000;
const MAX_TOKENS = 4096;
const MIN_TOKENS = 1;
const MAX_TEMPERATURE = 2;

function corsHeaders(request: Request, env: CoreEnv): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin"
  };
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map(item => item.trim()).filter(Boolean);
  const origin = request.headers.get("Origin");
  if (allowed.length === 0) {
    headers["Access-Control-Allow-Origin"] = "*";
  } else if (origin && allowed.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function json(data: unknown, request: Request, env: CoreEnv, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  for (const [key, value] of Object.entries(corsHeaders(request, env))) headers.set(key, value);
  return Response.json(data, { ...init, headers });
}

function errorJson(request: Request, env: CoreEnv, message: string, status: number): Response {
  return json({ error: { message } }, request, env, { status });
}

function publicModel(env: CoreEnv): string {
  return (env.NEXORA_MODEL ?? "").trim() || NEXORA_DEFAULT_MODEL;
}

function upstreamModel(env: CoreEnv): string | null {
  const value = (env.NEXORA_UPSTREAM_MODEL ?? env.CLOUD_MODEL ?? "").trim();
  return value || null;
}

/** Chunk SSE no formato OpenAI (compatível com o streaming do app). */
export function sseChunk(
  id: string,
  created: number,
  model: string,
  content: string,
  finishReason: "stop" | null = null
): string {
  return `data: ${JSON.stringify({
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{
      index: 0,
      delta: content ? { role: "assistant", content } : {},
      finish_reason: finishReason
    }]
  })}\n\n`;
}

function sseResponse(request: Request, env: CoreEnv, body: ReadableStream<Uint8Array>): Response {
  const headers = new Headers({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache"
  });
  for (const [key, value] of Object.entries(corsHeaders(request, env))) headers.set(key, value);
  return new Response(body, { status: 200, headers });
}

interface StreamParams {
  messages: CoreMessage[];
  requestedModel: string;
  alias: string;
  configuredUpstream: string | null;
  maxTokens: number;
  temperature: number;
}

async function streamCompletion(request: Request, env: CoreEnv, params: StreamParams): Promise<Response> {
  const encoder = new TextEncoder();
  const id = `chatcmpl-${crypto.randomUUID()}`;
  const created = Math.floor(Date.now() / 1000);
  const modelForUpstream = params.requestedModel === params.alias
    ? params.configuredUpstream ?? params.requestedModel
    : params.requestedModel;
  const workersAiModel = params.requestedModel === params.alias && !params.configuredUpstream
    ? WORKERS_AI_DEFAULT_MODEL
    : modelForUpstream;
  const useWorkersAi = env.AI && !(env.CLOUD_API_URL && env.CLOUD_API_KEY && params.configuredUpstream);

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        if (useWorkersAi) {
          const result = await generateWorkersAiResponse(params.messages, env.AI!, {
            model: workersAiModel,
            maxTokens: params.maxTokens,
            temperature: params.temperature
          });
          controller.enqueue(encoder.encode(sseChunk(id, created, params.requestedModel, result.text, "stop")));
        } else {
          await generateCloudStream(params.messages, env, {
            model: modelForUpstream,
            maxTokens: params.maxTokens,
            temperature: params.temperature,
            signal: request.signal,
            onDelta: delta => {
              controller.enqueue(encoder.encode(sseChunk(id, created, params.requestedModel, delta)));
            }
          });
          controller.enqueue(encoder.encode(sseChunk(id, created, params.requestedModel, "", "stop")));
        }
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      } catch (error) {
        const message = error instanceof Error ? error.message : "Erro desconhecido.";
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: { message } })}\n\n`));
        controller.close();
      }
    }
  });

  return sseResponse(request, env, body);
}

function secureEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function authorizeV1(request: Request, env: CoreEnv): Response | null {
  const expected = (env.NEXORA_API_KEY ?? "").trim();
  if (!expected) {
    return errorJson(request, env, "NEXORA_API_KEY não configurada no servidor.", 503);
  }

  const header = request.headers.get("Authorization") ?? "";
  if (!header.startsWith("Bearer ")) {
    return errorJson(request, env, "Chave de API ausente.", 401);
  }

  const token = header.slice(7).trim();
  if (!token || !secureEquals(token, expected)) {
    return errorJson(request, env, "Chave de API inválida.", 401);
  }

  return null;
}

/** Rate limit por IP quando o banco D1 está configurado. */
async function applyRateLimit(request: Request, env: CoreEnv): Promise<Response | null> {
  if (!env.DB) return null;

  const ip = request.headers.get("cf-connecting-ip")
    ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? "local";
  const configured = Number(env.RATE_LIMIT ?? "30");
  const limit = Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 30;

  try {
    const result = await checkRateLimit(env.DB, ip, limit, 60);
    if (result.allowed) return null;
    return errorJson(request, env, `Limite de requisições atingido. Tente de novo em ${result.retryAfter}s.`, 429);
  } catch {
    // Banco com problema não deve derrubar o gateway.
    return null;
  }
}

interface ChatCompletionBody {
  model?: unknown;
  messages?: unknown;
  max_tokens?: unknown;
  temperature?: unknown;
  stream?: unknown;
}

function validateMessages(value: unknown): CoreMessage[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MESSAGES) {
    return null;
  }

  const valid = value.every(message =>
    message &&
    typeof message === "object" &&
    ["system", "user", "assistant"].includes(String((message as CoreMessage).role)) &&
    typeof (message as CoreMessage).content === "string" &&
    (message as CoreMessage).content.length > 0 &&
    (message as CoreMessage).content.length <= MAX_MESSAGE_CHARS
  );

  return valid ? value as CoreMessage[] : null;
}

export async function routeRequest(
  request: Request,
  env: CoreEnv
): Promise<Response> {
  const url = new URL(request.url);
  const reply = (data: unknown, init?: ResponseInit) => json(data, request, env, init);
  const fail = (message: string, status: number) => errorJson(request, env, message, status);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }

  if (url.pathname === "/api/health" && request.method === "GET") {
    return reply({
      name: "NEXORA CORE",
      status: "online",
      version: env.CORE_VERSION ?? "0.1.0",
      engines: {
        local: false,
        cloud: hasUpstream(env),
        workersAi: Boolean(env.AI)
      },
      nexora: {
        model: publicModel(env),
        upstreamConfigured: hasUpstream(env),
        apiKeyConfigured: Boolean((env.NEXORA_API_KEY ?? "").trim())
      }
    });
  }

  // ---------------------------------------------------------- provedor NEXORA

  if (url.pathname === "/v1/models" && request.method === "GET") {
    const denied = authorizeV1(request, env);
    if (denied) return denied;
    const limited = await applyRateLimit(request, env);
    if (limited) return limited;

    return reply({
      object: "list",
      data: [
        {
          id: publicModel(env),
          object: "model",
          created: 0,
          owned_by: "nexora",
          capabilities: ["chat", "code", "stream"],
          context_window: 32768,
          upstream: upstreamModel(env) ?? (env.AI ? WORKERS_AI_DEFAULT_MODEL : null)
        }
      ]
    });
  }

  if (url.pathname === "/v1/chat/completions" && request.method === "POST") {
    const denied = authorizeV1(request, env);
    if (denied) return denied;
    const limited = await applyRateLimit(request, env);
    if (limited) return limited;

    let body: ChatCompletionBody;
    try {
      body = await request.json() as ChatCompletionBody;
    } catch {
      return fail("Formato JSON inválido.", 400);
    }

    const messages = validateMessages(body.messages);
    if (!messages) {
      return fail("Histórico de mensagens inválido.", 400);
    }

    const requestedModel = typeof body.model === "string" && body.model.trim()
      ? body.model.trim()
      : publicModel(env);

    let maxTokens = 512;
    if (body.max_tokens !== undefined) {
      if (
        typeof body.max_tokens !== "number" ||
        !Number.isInteger(body.max_tokens) ||
        body.max_tokens < MIN_TOKENS ||
        body.max_tokens > MAX_TOKENS
      ) {
        return fail(`max_tokens deve ser inteiro entre ${MIN_TOKENS} e ${MAX_TOKENS}.`, 400);
      }
      maxTokens = body.max_tokens;
    }

    let temperature = 0.7;
    if (body.temperature !== undefined) {
      if (
        typeof body.temperature !== "number" ||
        !Number.isFinite(body.temperature) ||
        body.temperature < 0 ||
        body.temperature > MAX_TEMPERATURE
      ) {
        return fail(`temperature deve estar entre 0 e ${MAX_TEMPERATURE}.`, 400);
      }
      temperature = body.temperature;
    }

    const alias = publicModel(env);
    const configuredUpstream = upstreamModel(env);
    // O modelo próprio (nexora-1) é um alias para o modelo upstream configurado.
    const modelForUpstream = requestedModel === alias
      ? configuredUpstream ?? requestedModel
      : requestedModel;

    if (body.stream === true) {
      if (!hasUpstream(env)) return fail("Provedor de IA não configurado.", 503);
      return streamCompletion(request, env, {
        messages, requestedModel, alias, configuredUpstream, maxTokens, temperature
      });
    }

    try {
      // No Workers AI, o alias sem upstream definido usa o modelo padrão da Cloudflare.
      const workersAiModel = requestedModel === alias && !configuredUpstream
        ? WORKERS_AI_DEFAULT_MODEL
        : modelForUpstream;
      const result = env.AI && !(env.CLOUD_API_URL && env.CLOUD_API_KEY && configuredUpstream)
        ? await generateWorkersAiResponse(messages, env.AI, {
            model: workersAiModel,
            maxTokens,
            temperature
          })
        : await generateCloudResponse(messages, env, {
            model: modelForUpstream,
            maxTokens,
            temperature,
            signal: request.signal
          });

      return reply({
        id: `chatcmpl-${crypto.randomUUID()}`,
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: requestedModel,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: result.text },
            finish_reason: "stop"
          }
        ],
        nexora: {
          provider: "nexora-core",
          upstream_model: result.model
        }
      });
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : "Erro desconhecido.";

      const status = message === "Provedor de IA não configurado."
        ? 503
        : 502;

      return fail(message, status);
    }
  }

  // ------------------------------------------------- contrato legado /api/chat

  if (url.pathname === "/api/chat" && request.method === "POST") {
    let body: { messages?: CoreMessage[] };

    try {
      body = await request.json() as { messages?: CoreMessage[] };
    } catch {
      return reply(
        { error: "Formato JSON inválido." },
        { status: 400 }
      );
    }

    if (
      !Array.isArray(body.messages) ||
      body.messages.length === 0 ||
      body.messages.length > 30
    ) {
      return reply(
        { error: "Histórico de mensagens inválido." },
        { status: 400 }
      );
    }

    const valid = body.messages.every(message =>
      message &&
      ["system", "user", "assistant"].includes(message.role) &&
      typeof message.content === "string" &&
      message.content.length <= 8000
    );

    if (!valid) {
      return reply(
        { error: "Uma ou mais mensagens são inválidas." },
        { status: 400 }
      );
    }

    try {
      const result = env.AI && !(env.CLOUD_API_URL && env.CLOUD_API_KEY)
        ? await generateWorkersAiResponse(body.messages, env.AI, {
            model: upstreamModel(env) ?? WORKERS_AI_DEFAULT_MODEL
          })
        : await generateCloudResponse(
            body.messages,
            env
          );

      return reply({
        text: result.text,
        model: result.model
      });
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : "Erro desconhecido.";

      const status = message === "Provedor de IA não configurado."
        ? 503
        : 502;

      return reply(
        { error: message },
        { status }
      );
    }
  }

  return reply(
    { error: "Endpoint não encontrado." },
    { status: 404 }
  );
}
