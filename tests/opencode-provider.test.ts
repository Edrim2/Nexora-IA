import test from "node:test";
import assert from "node:assert/strict";

import { OpenCodeEngine } from "../src/ai/OpenCodeEngine.ts";
import type { GenerateEvent, PermissionRequestView } from "../src/ai/types.ts";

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
    { type: "assistant", id: "m2", content: [{ type: "text", text: "resposta do agente" }], time: { created: 2 } },
    { type: "idle", outcome: "succeeded", time: { created: 3 } }
  ]
};

function engine(config: ConstructorParameters<typeof OpenCodeEngine>[0] = {}) {
  return new OpenCodeEngine({ baseUrl: "http://127.0.0.1:4096", pollIntervalMs: 1, ...config });
}

test("OpenCodeEngine cria sessão, envia prompt e extrai o texto por polling", async () => {
  const { calls, restore } = mockFetch(call => {
    if (call.url.endsWith("/api/session") && call.method === "POST") return { json: { data: { id: "ses1" } } };
    if (call.url.endsWith("/api/session/ses1/prompt")) return { json: { data: {} } };
    if (call.url.endsWith("/api/session/ses1/message")) return { json: MESSAGES_OK };
    if (call.url.endsWith("/api/session/ses1/permission")) return { json: { data: [] } };
    throw new Error(`rota inesperada: ${call.method} ${call.url}`);
  });

  try {
    const result = await engine({ directory: "/projeto" }).generate("olá", { history: [], requestId: "conv1" });
    assert.equal(result.text, "resposta do agente");
    assert.equal(result.provider, "cloud");

    const urls = calls.map(c => `${c.method} ${c.url}`);
    assert.equal(urls[0], "POST http://127.0.0.1:4096/api/session");
    assert.equal(urls[1], "POST http://127.0.0.1:4096/api/session/ses1/prompt");
    assert.ok(urls[2].startsWith("GET http://127.0.0.1:4096/api/session/ses1/message"));
    assert.equal(JSON.parse(calls[0].body ?? "{}").location.directory, "/projeto");
    assert.equal(JSON.parse(calls[1].body ?? "{}").text, "olá");

    // Segunda mensagem reusa a sessão.
    const before = calls.filter(c => c.url.endsWith("/api/session") && c.method === "POST").length;
    await engine().generate("de novo", { history: [], requestId: "outra" });
    assert.equal(calls.filter(c => c.url.endsWith("/api/session") && c.method === "POST").length, before + 1);
  } finally {
    restore();
  }
});

test("OpenCodeEngine envia histórico só na primeira mensagem e inclui system prompt", async () => {
  const prompts: string[] = [];
  const { restore } = mockFetch(call => {
    if (call.url.endsWith("/api/session")) return { json: { data: { id: "ses1" } } };
    if (call.url.endsWith("/prompt")) { prompts.push(JSON.parse(call.body ?? "{}").text); return { json: {} }; }
    if (call.url.endsWith("/message")) return { json: MESSAGES_OK };
    if (call.url.endsWith("/permission")) return { json: { data: [] } };
    throw new Error(`rota inesperada: ${call.url}`);
  });

  try {
    const instance = engine();
    await instance.generate("primeira", {
      history: [{ role: "user", content: "antiga" }, { role: "assistant", content: "resposta antiga" }],
      systemPrompt: "Você é a NEXORA.",
      requestId: "x"
    });
    await instance.generate("segunda", { history: [], systemPrompt: "Você é a NEXORA.", requestId: "x" });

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
    if (call.url.endsWith("/message")) return { json: MESSAGES_OK };
    if (call.url.endsWith("/permission")) return { json: { data: [] } };
    throw new Error(`rota inesperada: ${call.url}`);
  });

  try {
    const instance = new OpenCodeEngine({
      baseUrl: "https://opencode.exemplo.com",
      token: "tok",
      model: "github-copilot/gpt-4o",
      pollIntervalMs: 1
    });
    await instance.generate("oi", { history: [] });
    assert.equal(calls[0].headers?.Authorization, "Bearer tok");
    const modelCall = calls.find(c => c.url.endsWith("/model"));
    assert.ok(modelCall);
    assert.deepEqual(JSON.parse(modelCall.body ?? "{}"), { model: { providerID: "github-copilot", id: "gpt-4o" } });
  } finally {
    restore();
  }
});

test("OpenCodeEngine emite ferramentas e texto ao vivo", async () => {
  let polls = 0;
  const { restore } = mockFetch(call => {
    if (call.url.endsWith("/api/session")) return { json: { data: { id: "ses1" } } };
    if (call.url.endsWith("/prompt")) return { json: {} };
    if (call.url.endsWith("/permission")) return { json: { data: [] } };
    if (call.url.endsWith("/message")) {
      polls++;
      if (polls === 1) {
        return { json: { data: [
          { type: "user", text: "oi", time: { created: 1 } },
          { type: "assistant", id: "m2", content: [
            { type: "tool", id: "tool1", name: "bash" },
            { type: "text", text: "primeira parte" }
          ], time: { created: 2 } }
        ] } };
      }
      if (polls === 2) {
        return { json: { data: [
          { type: "user", text: "oi", time: { created: 1 } },
          { type: "assistant", id: "m2", content: [
            { type: "tool", id: "tool1", name: "bash" },
            { type: "text", text: "primeira parte e a segunda" }
          ], time: { created: 2 } }
        ] } };
      }
      return { json: MESSAGES_OK };
    }
    throw new Error(`rota inesperada: ${call.url}`);
  });

  try {
    const events: GenerateEvent[] = [];
    const result = await engine().generate("oi", { history: [], onEvent: event => events.push(event) });
    assert.equal(result.text, "resposta do agente");
    assert.deepEqual(events.filter(e => e.kind === "tool").map(e => e.text), ["Ferramenta: bash"]);
    assert.equal(events.filter(e => e.kind === "text").map(e => e.text).join(""), "primeira parte e a segunda");
  } finally {
    restore();
  }
});

test("OpenCodeEngine responde permissão pedida pelo agente", async () => {
  const { calls, restore } = mockFetch(call => {
    if (call.url.endsWith("/api/session")) return { json: { data: { id: "ses1" } } };
    if (call.url.endsWith("/prompt")) return { json: {} };
    if (call.url.endsWith("/message")) return { json: MESSAGES_OK };
    if (call.url.endsWith("/permission")) return { json: { data: [
      { id: "perm1", sessionID: "ses1", action: "bash", resources: ["rm build"] }
    ] } };
    if (call.url.includes("/permission/perm1/reply")) return { json: {} };
    throw new Error(`rota inesperada: ${call.url}`);
  });

  try {
    const seen: PermissionRequestView[] = [];
    await engine().generate("oi", {
      history: [],
      requestPermission: async request => { seen.push(request); return "once"; }
    });
    assert.equal(seen[0].action, "bash");
    assert.deepEqual(seen[0].resources, ["rm build"]);
    const reply = calls.find(c => c.url.includes("/permission/perm1/reply"));
    assert.ok(reply);
    assert.deepEqual(JSON.parse(reply.body ?? "{}"), { decision: "once" });
  } finally {
    restore();
  }
});

test("OpenCodeEngine reporta falha da sessão sem inventar resposta", async () => {
  const { restore } = mockFetch(call => {
    if (call.url.endsWith("/api/session")) return { json: { data: { id: "ses1" } } };
    if (call.url.endsWith("/prompt")) return { json: {} };
    if (call.url.endsWith("/permission")) return { json: { data: [] } };
    if (call.url.endsWith("/message")) {
      return { json: { data: [
        { type: "user", text: "oi", time: { created: 1 } },
        { type: "assistant", id: "m2", content: [], error: { message: "modelo sem acesso" }, time: { created: 2 } },
        { type: "idle", outcome: "failed", error: { message: "modelo sem acesso" }, time: { created: 3 } }
      ] } };
    }
    throw new Error(`rota inesperada: ${call.url}`);
  });

  try {
    await assert.rejects(() => engine().generate("oi", { history: [] }), /OpenCode falhou: modelo sem acesso/);
  } finally {
    restore();
  }
});

test("OpenCodeEngine interrompe no tempo esgotado", async () => {
  const { calls, restore } = mockFetch(call => {
    if (call.url.endsWith("/api/session")) return { json: { data: { id: "ses1" } } };
    if (call.url.endsWith("/prompt")) return { json: {} };
    if (call.url.endsWith("/permission")) return { json: { data: [] } };
    if (call.url.endsWith("/interrupt")) return { json: {} };
    if (call.url.endsWith("/message")) {
      return { json: { data: [
        { type: "user", text: "oi", time: { created: 1 } },
        { type: "assistant", id: "m2", content: [{ type: "text", text: "pensando" }], time: { created: 2 } }
      ] } };
    }
    throw new Error(`rota inesperada: ${call.url}`);
  });

  try {
    await assert.rejects(
      () => engine({ timeoutMs: 30 }).generate("oi", { history: [] }),
      /tempo esgotado/i
    );
    assert.ok(calls.some(c => c.url.endsWith("/interrupt")));
  } finally {
    restore();
  }
});

test("OpenCodeEngine usa Basic auth quando há usuário", async () => {
  const { calls, restore } = mockFetch(call => {
    if (call.url.endsWith("/api/session")) return { json: { data: { id: "ses1" } } };
    if (call.url.endsWith("/prompt")) return { json: {} };
    if (call.url.endsWith("/permission")) return { json: { data: [] } };
    if (call.url.endsWith("/message")) return { json: MESSAGES_OK };
    throw new Error(`rota inesperada: ${call.url}`);
  });
  try {
    await engine({ token: "senha", username: "opencode" }).generate("oi", { history: [] });
    assert.equal(calls[0].headers?.Authorization, `Basic ${Buffer.from("opencode:senha").toString("base64")}`);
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
    assert.deepEqual(await engine().listModels(), ["github-copilot/gpt-4o", "claude"]);
  } finally {
    restore();
  }
});

test("OpenCodeEngine aceita mensagens em ordem decrescente (servidor V2 real)", async () => {
  const descending = {
    data: [
      { type: "idle", outcome: "succeeded", time: { created: 4 } },
      { type: "assistant", id: "m2", content: [{ type: "text", text: "resposta nova-primeiro" }], time: { created: 3 } },
      { type: "user", text: "olá", time: { created: 2 } }
    ]
  };
  const { restore } = mockFetch(call => {
    if (call.url.endsWith("/api/session")) return { json: { data: { id: "ses1" } } };
    if (call.url.endsWith("/prompt")) return { json: {} };
    if (call.url.endsWith("/permission")) return { json: { data: [] } };
    if (call.url.endsWith("/message")) return { json: descending };
    throw new Error(`rota inesperada: ${call.url}`);
  });
  try {
    const result = await engine({ pollIntervalMs: 1 }).generate("olá", { history: [] });
    assert.equal(result.text, "resposta nova-primeiro");
  } finally {
    restore();
  }
});
