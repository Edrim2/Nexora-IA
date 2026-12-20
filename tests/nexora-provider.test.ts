import test from "node:test";
import assert from "node:assert/strict";

import {
  NEXORA_DEFAULT_MODEL,
  NEXORA_PROVIDER_ID,
  NexoraEngine
} from "../src/ai/NexoraEngine.ts";
import { createDefaultRegistry } from "../src/ai/ProviderRegistry.ts";
import { createNexoraCore } from "../src/core/NexoraCore.ts";
import {
  DEFAULT_AI_SETTINGS,
  getModelForProvider,
  normalizeAiSettings,
  withModelForProvider
} from "../src/ai/aiSettings.ts";

test("NexoraEngine usa endpoint/chave/modelo próprios e formato OpenAI", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];

  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        model: NEXORA_DEFAULT_MODEL,
        choices: [{ message: { content: "  resposta NEXORA  " } }]
      })
    } as unknown as Response;
  }) as typeof fetch;

  try {
    const engine = new NexoraEngine({
      baseUrl: "https://api.nexora.ai/v1/",
      apiKey: "nxr_teste"
    });

    assert.equal(await engine.isAvailable(), true);

    const result = await engine.generate("olá", {
      history: [{ role: "assistant", content: "oi" }],
      systemPrompt: "sistema",
      maxTokens: 128,
      temperature: 0.2
    });

    assert.equal(result.text, "resposta NEXORA");
    assert.equal(result.provider, NEXORA_PROVIDER_ID);
    assert.equal(result.model, "nexora-1");

    const post = calls[0];
    assert.equal(post.url, "https://api.nexora.ai/v1/chat/completions");
    assert.equal(post.init?.method, "POST");
    const headers = post.init?.headers as Record<string, string>;
    assert.equal(headers.Authorization, "Bearer nxr_teste");

    const body = JSON.parse(String(post.init?.body)) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
      max_tokens: number;
      temperature: number;
    };
    assert.equal(body.model, "nexora-1");
    assert.deepEqual(body.messages.map(m => m.role), ["system", "assistant", "user"]);
    assert.equal(body.messages[2].content, "olá");
    assert.equal(body.max_tokens, 128);
    assert.equal(body.temperature, 0.2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("NexoraEngine permite escolher outro modelo no options.model", async () => {
  const originalFetch = globalThis.fetch;
  let sentModel = "";

  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    sentModel = (JSON.parse(String(init?.body)) as { model: string }).model;
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: "ok" } }] })
    } as unknown as Response;
  }) as typeof fetch;

  try {
    const engine = new NexoraEngine({ apiKey: "k", model: "nexora-1" });
    const result = await engine.generate("oi", { history: [], model: "nexora-1-mini" });
    assert.equal(sentModel, "nexora-1-mini");
    assert.equal(result.model, "nexora-1-mini");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("NexoraEngine sem chave remota se declara indisponível e não simula", async () => {
  const engine = new NexoraEngine({
    baseUrl: "https://api.nexora.ai/v1",
    apiKey: ""
  });
  assert.equal(await engine.isAvailable(), false);
  const status = await engine.getStatus();
  assert.equal(status.available, false);
  assert.match(status.message, /chave/i);
  await assert.rejects(
    () => engine.generate("oi", { history: [] }),
    /chave/i
  );
});

test("NexoraEngine lista modelos com o próprio modelo sempre presente", async () => {
  const originalFetch = globalThis.fetch;
  let calledUrl = "";

  globalThis.fetch = (async (url: string) => {
    calledUrl = String(url);
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: [{ id: "nexora-1" }, { id: "nexora-2" }] })
    } as unknown as Response;
  }) as typeof fetch;

  try {
    const engine = new NexoraEngine({ apiKey: "k", model: "nexora-1" });
    const models = await engine.listModels();
    assert.equal(calledUrl, "https://api.nexora.ai/v1/models");
    assert.deepEqual(models, ["nexora-1", "nexora-2"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("registro padrão: NEXORA é o provedor padrão e local foi removido", () => {
  const registry = createDefaultRegistry();
  assert.equal(registry.getDefault()?.id, "nexora");
  assert.equal(registry.has("nexora"), true);
  assert.equal(registry.has("copilot"), true);
  assert.equal(registry.has("custom"), true);
  assert.equal(registry.has("local"), false);
  assert.deepEqual(registry.list().map(item => item.id), ["nexora", "copilot", "custom", "opencode"]);

  const selected = createDefaultRegistry({ provider: "copilot", copilotToken: "ghp_x" });
  assert.equal(selected.getDefault()?.id, "copilot");
  assert.deepEqual(selected.list().map(item => item.id), ["copilot", "nexora", "custom", "opencode"]);

  const core = createNexoraCore();
  assert.equal(core.getDefaultProviderId(), "nexora");
});

test("settings: modelo próprio padrão e troca de modelo por provedor", () => {
  const settings = normalizeAiSettings({});
  assert.equal(settings.provider, "nexora");
  assert.equal(settings.nexoraModel, "nexora-1");
  assert.equal(getModelForProvider(settings), "nexora-1");
  assert.equal(getModelForProvider(settings, "copilot"), "gpt-4o");
  assert.equal(DEFAULT_AI_SETTINGS.nexoraBaseUrl, "https://api.nexora.ai/v1");

  const changed = withModelForProvider(settings, "nexora", "nexora-2");
  assert.equal(getModelForProvider(changed), "nexora-2");
  assert.equal(getModelForProvider(changed, "custom"), "nexora-1");

  const safe = normalizeAiSettings({ provider: "invalido", nexoraModel: "   " });
  assert.equal(safe.provider, "nexora");
  assert.equal(safe.nexoraModel, "nexora-1");
});
