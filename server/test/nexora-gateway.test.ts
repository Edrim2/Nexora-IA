import test from "node:test";
import assert from "node:assert/strict";

import { routeRequest, type CoreEnv } from "../src/router.ts";

const baseEnv: CoreEnv = {
  CORE_VERSION: "0.1.0",
  NEXORA_API_KEY: "nxr_secret",
  NEXORA_MODEL: "nexora-1",
  NEXORA_UPSTREAM_MODEL: "meta-llama/Llama-3.1-8B-Instruct",
  CLOUD_API_URL: "https://upstream.example/v1/chat/completions",
  CLOUD_API_KEY: "upstream_key",
  CLOUD_MODEL: "fallback-model"
};

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`https://nexora.example${path}`, init);
}

test("gateway /v1/models exige chave NEXORA", async () => {
  const noAuth = await routeRequest(request("/v1/models"), baseEnv);
  assert.equal(noAuth.status, 401);

  const wrong = await routeRequest(request("/v1/models", {
    headers: { Authorization: "Bearer errada" }
  }), baseEnv);
  assert.equal(wrong.status, 401);

  const noKeyConfigured = await routeRequest(request("/v1/models"), { ...baseEnv, NEXORA_API_KEY: "" });
  assert.equal(noKeyConfigured.status, 503);

  const ok = await routeRequest(request("/v1/models", {
    headers: { Authorization: "Bearer nxr_secret" }
  }), baseEnv);
  assert.equal(ok.status, 200);
  const body = await ok.json() as { data: Array<{ id: string }> };
  assert.deepEqual(body.data.map(item => item.id), ["nexora-1"]);
});

test("gateway /v1/chat/completions mapeia nexora-1 para o upstream e responde OpenAI", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];

  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        model: "meta-llama/Llama-3.1-8B-Instruct:provider",
        choices: [{ message: { content: "resposta do gateway" } }]
      })
    } as unknown as Response;
  }) as typeof fetch;

  try {
    const response = await routeRequest(request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer nxr_secret"
      },
      body: JSON.stringify({
        model: "nexora-1",
        messages: [
          { role: "system", content: "sys" },
          { role: "user", content: "olá" }
        ],
        max_tokens: 128,
        temperature: 0.3
      })
    }), baseEnv);

    assert.equal(response.status, 200);
    const body = await response.json() as {
      model: string;
      choices: Array<{ message: { role: string; content: string } }>;
      nexora: { provider: string; upstream_model: string };
    };
    assert.equal(body.model, "nexora-1");
    assert.equal(body.choices[0].message.content, "resposta do gateway");
    assert.equal(body.choices[0].message.role, "assistant");
    assert.equal(body.nexora.provider, "nexora-core");
    assert.equal(body.nexora.upstream_model, "meta-llama/Llama-3.1-8B-Instruct:provider");

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://upstream.example/v1/chat/completions");
    const headers = calls[0].init?.headers as Record<string, string>;
    assert.equal(headers.Authorization, "Bearer upstream_key");
    const sent = JSON.parse(String(calls[0].init?.body)) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
      max_tokens: number;
      temperature: number;
    };
    assert.equal(sent.model, "meta-llama/Llama-3.1-8B-Instruct");
    assert.equal(sent.messages.length, 2);
    assert.equal(sent.max_tokens, 128);
    assert.equal(sent.temperature, 0.3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("gateway valida mensagens e parâmetros antes de chamar o upstream", async () => {
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer nxr_secret"
  };

  const invalidMessages = await routeRequest(request("/v1/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify({ model: "nexora-1", messages: [] })
  }), baseEnv);
  assert.equal(invalidMessages.status, 400);

  const invalidTokens = await routeRequest(request("/v1/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: "nexora-1",
      messages: [{ role: "user", content: "oi" }],
      max_tokens: 99999
    })
  }), baseEnv);
  assert.equal(invalidTokens.status, 400);

  const invalidStreamTokens = await routeRequest(request("/v1/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: "nexora-1",
      messages: [{ role: "user", content: "oi" }],
      stream: true,
      max_tokens: 99999
    })
  }), baseEnv);
  assert.equal(invalidStreamTokens.status, 400);
});

test("gateway faz streaming SSE no formato OpenAI e respeita o alias nexora-1", async () => {
  const originalFetch = globalThis.fetch;
  let sentBody = "";

  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    sentBody = String(init?.body ?? "");
    const sse = [
      'data: {"choices":[{"delta":{"content":"Olá"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":" mundo"}}]}',
      '',
      'data: [DONE]',
      ''
    ].join("\n");
    return {
      ok: true,
      status: 200,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(sse));
          controller.close();
        }
      })
    } as unknown as Response;
  }) as typeof fetch;

  try {
    const response = await routeRequest(request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer nxr_secret"
      },
      body: JSON.stringify({
        model: "nexora-1",
        messages: [{ role: "user", content: "oi" }],
        stream: true
      })
    }), baseEnv);

    assert.equal(response.status, 200);
    assert.match(response.headers.get("Content-Type") ?? "", /text\/event-stream/);
    const text = await response.text();
    const lines = text.split("\n").filter(line => line.startsWith("data: "));
    assert.equal(lines.length, 4);
    assert.deepEqual(
      lines.slice(0, 2).map(line => JSON.parse(line.slice(6)).choices[0].delta.content),
      ["Olá", " mundo"]
    );
    assert.equal(JSON.parse(lines[2].slice(6)).choices[0].finish_reason, "stop");
    assert.equal(lines[3], "data: [DONE]");
    assert.equal(JSON.parse(sentBody).model, "meta-llama/Llama-3.1-8B-Instruct");
    assert.equal(JSON.parse(sentBody).stream, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("gateway sem upstream recusa streaming com 503 (não simula)", async () => {
  const response = await routeRequest(request("/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer nxr_secret"
    },
    body: JSON.stringify({
      model: "nexora-1",
      messages: [{ role: "user", content: "oi" }],
      stream: true
    })
  }), { ...baseEnv, CLOUD_API_URL: "", CLOUD_MODEL: "", NEXORA_UPSTREAM_MODEL: "" });
  assert.equal(response.status, 503);
});

test("/v1/models anuncia capacidades do modelo próprio", async () => {
  const response = await routeRequest(request("/v1/models", {
    headers: { Authorization: "Bearer nxr_secret" }
  }), baseEnv);
  assert.equal(response.status, 200);
  const body = await response.json() as { data: Array<Record<string, unknown>> };
  assert.deepEqual(body.data[0].capabilities, ["chat", "code", "stream"]);
  assert.equal(body.data[0].owned_by, "nexora");
  assert.equal(body.data[0].upstream, "meta-llama/Llama-3.1-8B-Instruct");
});

test("gateway sem upstream configurado responde 503 e não simula", async () => {
  const response = await routeRequest(request("/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer nxr_secret"
    },
    body: JSON.stringify({
      model: "nexora-1",
      messages: [{ role: "user", content: "oi" }]
    })
  }), { ...baseEnv, CLOUD_API_URL: "", CLOUD_MODEL: "", NEXORA_UPSTREAM_MODEL: "" });
  assert.equal(response.status, 503);
  const body = await response.json() as { error: { message: string } };
  assert.match(body.error.message, /não configurado/i);
});

test("gateway mantém /api/chat legado e /api/health", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      model: "fallback-model",
      choices: [{ message: { content: "legado ok" } }]
    })
  } as unknown as Response)) as typeof fetch;

  try {
    const health = await routeRequest(request("/api/health"), baseEnv);
    assert.equal(health.status, 200);
    const healthBody = await health.json() as {
      engines: { cloud: boolean };
      nexora: { model: string; upstreamConfigured: boolean; apiKeyConfigured: boolean };
    };
    assert.equal(healthBody.engines.cloud, true);
    assert.equal(healthBody.nexora.model, "nexora-1");
    assert.equal(healthBody.nexora.upstreamConfigured, true);
    assert.equal(healthBody.nexora.apiKeyConfigured, true);

    const legacy = await routeRequest(request("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "oi" }]
      })
    }), baseEnv);
    assert.equal(legacy.status, 200);
    const body = await legacy.json() as { text: string };
    assert.equal(body.text, "legado ok");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("gateway usa Workers AI quando não há upstream OpenAI-compatible", async () => {
  const calls: Array<{ model: string; input: Record<string, unknown> }> = [];
  const AI = {
    async run(model: string, input: Record<string, unknown>) {
      calls.push({ model, input });
      return { response: "resposta do workers ai" };
    }
  };
  const env: CoreEnv = {
    ...baseEnv,
    CLOUD_API_URL: "",
    CLOUD_MODEL: "",
    NEXORA_UPSTREAM_MODEL: "",
    AI
  };

  const response = await routeRequest(request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer nxr_secret" },
    body: JSON.stringify({ model: "nexora-1", messages: [{ role: "user", content: "oi" }], max_tokens: 64 })
  }), env);

  assert.equal(response.status, 200);
  const body = await response.json() as {
    choices: Array<{ message: { content: string } }>;
    nexora: { upstream_model: string };
  };
  assert.equal(body.choices[0].message.content, "resposta do workers ai");
  assert.equal(body.nexora.upstream_model, "@cf/meta/llama-3.1-8b-instruct");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, "@cf/meta/llama-3.1-8b-instruct");
  assert.deepEqual(calls[0].input.messages, [{ role: "user", content: "oi" }]);
  assert.equal(calls[0].input.max_tokens, 64);

  const health = await routeRequest(request("/api/health"), env);
  const healthBody = await health.json() as { engines: { workersAi: boolean; cloud: boolean } };
  assert.equal(healthBody.engines.workersAi, true);
  assert.equal(healthBody.engines.cloud, true);
});

test("gateway lê resposta no formato OpenAI do Workers AI", async () => {
  const AI = {
    async run() { return { choices: [{ message: { content: "formato openai" } }] }; }
  };
  const env: CoreEnv = { ...baseEnv, CLOUD_API_URL: "", CLOUD_MODEL: "", NEXORA_UPSTREAM_MODEL: "", AI };

  const response = await routeRequest(request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer nxr_secret" },
    body: JSON.stringify({ model: "nexora-1", messages: [{ role: "user", content: "oi" }] })
  }), env);
  assert.equal(response.status, 200);
  const body = await response.json() as { choices: Array<{ message: { content: string } }> };
  assert.equal(body.choices[0].message.content, "formato openai");
});
