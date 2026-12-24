import test from "node:test";
import assert from "node:assert/strict";

import { describeToolchain, probeToolchain, webContainerCapable } from "../src/runtime/toolchainProbe.ts";

test("probeToolchain reconhece um Dev Core de verdade pelo /health", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    assert.equal(url, "http://127.0.0.1:9932/health");
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true, name: "NEXORA DEV CORE", root: "/root/nexora-workspace", version: "0.1.0" })
    } as unknown as Response;
  }) as typeof fetch;

  try {
    const status = await probeToolchain("http://127.0.0.1:9932");
    assert.equal(status.mode, "dev-core");
    assert.equal(status.root, "/root/nexora-workspace");
    assert.match(describeToolchain(status), /toolchain real/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("probeToolchain não finge Dev Core quando /health falha", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({ ok: false, status: 503, text: async () => "erro" })) as unknown as typeof fetch;
  try {
    const status = await probeToolchain("http://127.0.0.1:9932");
    assert.equal(status.mode, "embedded-vm");
    assert.match(describeToolchain(status), /ausente/);
    assert.equal(typeof webContainerCapable(), "boolean");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
