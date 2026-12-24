// Servidor local/LAN do usuário (Ollama, llama.cpp e similares).
// Ambos falam OpenAI-compatible: GET /v1/models e POST /v1/chat/completions.
// Este módulo só normaliza a URL que a pessoa cola e sonda o servidor —
// quem gera texto continua sendo o servidor dela, de verdade.

import { toUserErrorMessage } from "./errorMessages";

/**
 * Aceita a raiz (`http://192.168.1.10:11434`), o prefixo (`.../v1`) ou o
 * endpoint completo (`.../v1/chat/completions`) e devolve o endpoint final.
 */
export function normalizeChatCompletionsUrl(input: string): string {
  const url = input.trim().replace(/\/+$/, "");
  if (!url) return "";
  if (url.endsWith("/chat/completions")) return url;
  if (url.endsWith("/v1")) return `${url}/chat/completions`;
  return `${url}/v1/chat/completions`;
}

/** URL de listagem de modelos na mesma origem do servidor do usuário. */
export function localServerModelsUrl(input: string): string {
  const endpoint = normalizeChatCompletionsUrl(input);
  if (!endpoint) return "";
  try {
    return `${new URL(endpoint).origin}/v1/models`;
  } catch {
    return "";
  }
}

export interface LocalServerProbe {
  ok: boolean;
  models: string[];
  message: string;
}

/**
 * Sonda real do servidor em /v1/models (timeout curto).
 * Nunca inventa disponibilidade: erro vira mensagem acionável.
 */
export async function probeLocalServer(
  baseUrl: string,
  timeoutMs = 5000
): Promise<LocalServerProbe> {
  const url = localServerModelsUrl(baseUrl);
  if (!url) {
    return {
      ok: false,
      models: [],
      message: "URL inválida. Cole algo como http://192.168.1.10:11434/v1"
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (!response.ok) {
      return {
        ok: false,
        models: [],
        message: `O servidor respondeu HTTP ${response.status} em /v1/models. Confira se ele está rodando, a porta (Ollama: 11434, llama.cpp: 9931) e se a URL está certa.`
      };
    }

    const data = await response.json() as {
      data?: Array<{ id?: unknown }>;
    };
    const models = Array.isArray(data?.data)
      ? data.data
          .map(item => item?.id)
          .filter((id): id is string => typeof id === "string" && id.length > 0)
          .slice(0, 10)
      : [];

    if (models.length === 0) {
      return {
        ok: false,
        models,
        message: "O servidor respondeu, mas nenhum modelo apareceu em /v1/models. Baixe um modelo primeiro (ex.: ollama pull llama3.2:1b) e tente de novo."
      };
    }

    return {
      ok: true,
      models,
      message: `Servidor no ar — ${models.length} modelo(s) disponível(is): ${models.join(", ")}`
    };
  } catch (error) {
    return {
      ok: false,
      models: [],
      message: toUserErrorMessage(error)
    };
  } finally {
    clearTimeout(timer);
  }
}
