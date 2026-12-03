import test from "node:test";
import assert from "node:assert/strict";

import { LocalEngine } from "../src/ai/LocalEngine.ts";

test("LocalEngine envia contrato único (prompt+history), nunca 'payload'", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; body: string }> = [];

  globalThis.fetch = (async (url: string, init?: { body?: string }) => {
    calls.push({ url: String(url), body: init?.body ?? "" });
    if (String(url).endsWith("/health")) return { ok: true } as Response;
    if (String(url).endsWith("/v1/models")) return { ok: true, json: async () => ({ data: [{ id: "modelo-real" }] }) } as unknown as Response;
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: "resposta" } }], model: "modelo-real" })
    } as unknown as Response;
  }) as typeof fetch;

  try {
    const engine = new LocalEngine({ baseUrl: "http://127.0.0.1:9931/" });
    assert.equal(await engine.isAvailable(), true);

    const result = await engine.generate("olá", {
      history: [{ role: "user", content: "antes" }, { role: "assistant", content: "resp" }]
    });
    assert.equal(result.text, "resposta");
    assert.equal(result.provider, "local");
    assert.equal(result.model, "modelo-real");

    const post = calls.find(c => c.url.endsWith("/v1/chat/completions"))!;
    const body = JSON.parse(post.body) as Record<string, unknown>;
    assert.ok(!("payload" in body), "campo payload não deve existir");
    assert.equal(post.url, "http://127.0.0.1:9931/v1/chat/completions");

    const messages = body.messages as Array<{ role: string; content: string }>;
    assert.deepEqual(messages.map(m => m.role), ["user", "assistant", "user"]);
    assert.equal(messages[messages.length - 1].content, "olá");
    assert.equal(body.max_tokens, 512);
    assert.equal(body.temperature, 0.7);
    assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("LocalEngine valida antes de cruzar a fronteira", async () => {
  const engine = new LocalEngine();
  await assert.rejects(() => engine.generate("   ", { history: [] }), /vazia/i);
  await assert.rejects(
    () => engine.generate("x", { history: [{ role: "x" as "user", content: "y" }] }),
    /role/i
  );
});

test("LocalEngine sem servidor rejeita honestamente", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("ECONNREFUSED"); }) as typeof fetch;
  try {
    const engine = new LocalEngine({ baseUrl: "http://127.0.0.1:9931" });
    assert.equal(await engine.isAvailable(), false);
    const status = await engine.getStatus();
    assert.equal(status.available, false);
    assert.equal(status.model, null);
    await assert.rejects(() => engine.generate("oi", { history: [] }));
  } finally { globalThis.fetch = originalFetch; }
});

test("LocalEngine não inventa modelo", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    ok: true, json: async () => ({ choices: [{ message: { content: "ok" } }] })
  })) as unknown as typeof fetch;
  try {
    const engine = new LocalEngine({ baseUrl: "http://127.0.0.1:9931" });
    const result = await engine.generate("oi", { history: [] });
    assert.equal(result.model, null);
  } finally { globalThis.fetch = originalFetch; }
});
