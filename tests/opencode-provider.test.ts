import test from "node:test";
import assert from "node:assert/strict";

import { OpenCodeEngine } from "../src/ai/OpenCodeEngine.ts";

interface Call { url: string; method: string; body?: string; headers?: Record<string, string>; }

function mockFetch(handler: (call: Call) => { status?: number; json?: unknown }) {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const call: Call = {
      url: String(url),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? init.body : undefined,
      headers: init?.headers as Record<string, string> | undefined
    };
    calls.push(call);
    const result = handler(call);
    const text = JSON.stringify(result.json ?? {});
    return {
      ok: (result.status ?? 200) >= 200 && (result.status ?? 200) < 300,
      status: result.status ?? 200,
      text: async () => text,
      json: async () => JSON.parse(text)
    } as unknown as Response;
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

const MESSAGES_OK = {
  data: [
    { type: "user", text: "olá", time: { created: 1 } },
    { type: "assistant", content: [{ type: "text", text: "resposta do agente" }], time: { created: 2 } },
    { type: "idle", outcome: "succeeded", time: { created: 3 } }
  ]
};

test("OpenCodeEngine cria sessão, envia prompt, espera e extrai o texto", async () => {
  const { calls, restore } = mockFetch(call => {
    if (call.url.endsWith("/api/session") && call.method === "POST") return { json: { data: { id: "ses1" } } };
    if (call.url.endsWith("/api/session/ses1/prompt")) return { json: { data: {} } };
    if (call.url.endsWith("/api/experimental/session/ses1/wait")) return { status: 204, json: {} };
    if (call.url.endsWith("/api/session/ses1/message")) return { json: MESSAGES_OK };
    throw new Error(`rota inesperada: ${call.method} ${call.url}`);
  });

  try {
    const engine = new OpenCodeEngine({ baseUrl: "http://127.0.0.1:4096/", directory: "/projeto" });
    assert.equal(await engine.isAvailable(), true);

    const result = await engine.generate("olá", { history: [], requestId: "conv1" });
    assert.equal(result.text, "resposta do agente");
    assert.equal(result.provider, "cloud");

    assert.deepEqual(calls.map(c => `${c.method} ${c.url}`), [
      "POST http://127.0.0.1:4096/api/session",
      "POST http://127.0.0.1:4096/api/session/ses1/prompt",
      "POST http://127.0.0.1:4096/api/experimental/session/ses1/wait",
      "GET http://127.0.0.1:4096/api/session/ses1/message"
    ]);
    assert.deepEqual(JSON.parse(calls[0].body ?? "{}").location, { directory: "/projeto" });
    assert.equal(JSON.parse(calls[1].body ?? "{}").text, "olá");

    // Segunda mensagem reusa a mesma sessão.
    await engine.generate("de novo", { history: [], requestId: "conv1" });
    assert.equal(calls.filter(c => c.url.endsWith("/api/session") && c.method === "POST").length, 1);
  } finally {
    restore();
  }
});

test("OpenCodeEngine envia histórico só na primeira mensagem e inclui system prompt", async () => {
  const prompts: string[] = [];
  const { restore } = mockFetch(call => {
    if (call.url.endsWith("/api/session")) return { json: { data: { id: "ses1" } } };
    if (call.url.endsWith("/prompt")) { prompts.push(JSON.parse(call.body ?? "{}").text); return { json: {} }; }
    if (call.url.endsWith("/wait")) return { status: 204, json: {} };
    if (call.url.endsWith("/message")) return { json: MESSAGES_OK };
    throw new Error(`rota inesperada: ${call.url}`);
  });

  try {
    const engine = new OpenCodeEngine({ baseUrl: "http://127.0.0.1:9", token: "segredo" });
    await engine.generate("primeira", {
      history: [{ role: "user", content: "antiga" }, { role: "assistant", content: "resposta antiga" }],
      systemPrompt: "Você é a NEXORA.",
      requestId: "x"
    });
    await engine.generate("segunda", { history: [], systemPrompt: "Você é a NEXORA.", requestId: "x" });

    assert.match(prompts[0], /Você é a NEXORA\./);
    assert.match(prompts[0], /Histórico recente:[\s\S]*antiga/);
    assert.match(prompts[1], /Você é a NEXORA\./);
    assert.doesNotMatch(prompts[1], /Histórico recente/);
  } finally {
    restore();
  }
});

test("OpenCodeEngine manda token e troca o modelo da sessão", async () => {
  const { calls, restore } = mockFetch(call => {
    if (call.url.endsWith("/api/session")) return { json: { data: { id: "ses1" } } };
    if (call.url.endsWith("/model")) return { status: 204, json: {} };
    if (call.url.endsWith("/prompt")) return { json: {} };
    if (call.url.endsWith("/wait")) return { status: 204, json: {} };
    if (call.url.endsWith("/message")) return { json: MESSAGES_OK };
    throw new Error(`rota inesperada: ${call.url}`);
  });

  try {
    const engine = new OpenCodeEngine({
      baseUrl: "https://opencode.exemplo.com",
      token: "tok",
      model: "github-copilot/gpt-4o"
    });
    await engine.generate("oi", { history: [] });
    assert.equal(calls[0].headers?.Authorization, "Bearer tok");
    const modelCall = calls.find(c => c.url.endsWith("/model"));
    assert.ok(modelCall);
    assert.deepEqual(JSON.parse(modelCall.body ?? "{}"), { model: { providerID: "github-copilot", id: "gpt-4o" } });
  } finally {
    restore();
  }
});

test("OpenCodeEngine reporta falha da sessão sem inventar resposta", async () => {
  const { restore } = mockFetch(call => {
    if (call.url.endsWith("/api/session")) return { json: { data: { id: "ses1" } } };
    if (call.url.endsWith("/prompt")) return { json: {} };
    if (call.url.endsWith("/wait")) return { status: 204, json: {} };
    if (call.url.endsWith("/message")) {
      return { json: { data: [
        { type: "user", text: "oi", time: { created: 1 } },
        { type: "assistant", content: [], error: { message: "modelo sem acesso" }, time: { created: 2 } },
        { type: "idle", outcome: "failed", error: { message: "modelo sem acesso" }, time: { created: 3 } }
      ] } };
    }
    throw new Error(`rota inesperada: ${call.url}`);
  });

  try {
    const engine = new OpenCodeEngine({ baseUrl: "http://localhost:4096" });
    await assert.rejects(() => engine.generate("oi", { history: [] }), /OpenCode falhou: modelo sem acesso/);
  } finally {
    restore();
  }
});

test("OpenCodeEngine lista modelos do servidor", async () => {
  const { restore } = mockFetch(call => {
    if (call.url.endsWith("/api/model")) {
      return { json: { data: [{ id: "gpt-4o", providerID: "github-copilot" }, { id: "claude" }] } };
    }
    throw new Error(`rota inesperada: ${call.url}`);
  });
  try {
    const engine = new OpenCodeEngine({ baseUrl: "http://127.0.0.1:4096" });
    assert.deepEqual(await engine.listModels(), ["github-copilot/gpt-4o", "claude"]);
  } finally {
    restore();
  }
});
