import test from "node:test";
import assert from "node:assert/strict";

import { AutoProviderEngine, hasFallback } from "../src/ai/AutoProviderEngine.ts";
import { ProviderRegistry } from "../src/ai/ProviderRegistry.ts";
import type { AIEngine } from "../src/ai/types.ts";

function fakeEngine(id: string, available: boolean, opts: { failGenerate?: boolean } = {}): AIEngine {
  return {
    id,
    async isAvailable() { return available; },
    async generate(prompt: string) {
      if (opts.failGenerate) throw new Error(`${id} falhou`);
      return { text: `${id}:${prompt}`, provider: id === "local" ? "local" : "cloud" };
    }
  };
}

test("AutoProviderEngine fallback automático entre provedores REAIS", async () => {
  const registry = new ProviderRegistry("local");
  registry.register({ id: "local", label: "local", kind: "local", cost: "free", offline: true, engine: fakeEngine("local", true, { failGenerate: true }) });
  registry.register({ id: "nexora-core", label: "core", kind: "cloud", cost: "free", offline: false, engine: fakeEngine("cloud", true) });

  const auto = new AutoProviderEngine(registry);
  assert.equal(await auto.isAvailable(), true);
  assert.equal(await hasFallback(registry), true);

  const result = await auto.generate("oi", { history: [] });
  assert.equal(result.text, "cloud:oi"); // local falhou -> cloud automaticamente
});

test("local indisponível -> pula pra próximo", async () => {
  const registry = new ProviderRegistry("local");
  registry.register({ id: "local", label: "local", kind: "local", cost: "free", offline: true, engine: fakeEngine("local", false) });
  registry.register({ id: "nexora-core", label: "core", kind: "cloud", cost: "free", offline: false, engine: fakeEngine("cloud", true) });

  const auto = new AutoProviderEngine(registry);
  const result = await auto.generate("x", { history: [] });
  assert.equal(result.text, "cloud:x");
});

test("sem segundo provedor -> sem inventar", async () => {
  const registry = new ProviderRegistry("local");
  registry.register({ id: "local", label: "local", kind: "local", cost: "free", offline: true, engine: fakeEngine("local", false) });

  const auto = new AutoProviderEngine(registry);
  assert.equal(await auto.isAvailable(), false);
  assert.equal(await hasFallback(registry), false);
  await assert.rejects(() => auto.generate("x", { history: [] }));
});

test("cancelamento não cai pra outro provedor", async () => {
  const registry = new ProviderRegistry("local");
  registry.register({ id: "local", label: "local", kind: "local", cost: "free", offline: true, engine: {
    id: "local", async isAvailable() { return true; },
    async generate() { throw new DOMException("cancel", "AbortError"); }
  } });
  registry.register({ id: "cloud", label: "c", kind: "cloud", cost: "free", offline: false, engine: fakeEngine("cloud", true) });

  const auto = new AutoProviderEngine(registry);
  await assert.rejects(() => auto.generate("x", { history: [] }), /cancel/i);
});
