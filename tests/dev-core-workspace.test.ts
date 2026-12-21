import test from "node:test";
import assert from "node:assert/strict";

import { DevCoreWorkspace } from "../src/runtime/devCoreWorkspace.ts";
import type { BridgeFetch, BridgeHttpResponse } from "../src/devintelligence/TestRunner.ts";

interface Call { url: string; init?: { method?: string; body?: string } }

function fakeHttp(handler: (call: Call) => { status?: number; json?: unknown; text?: string }) {
  const calls: Call[] = [];
  const http: BridgeFetch = async (url, init) => {
    const call: Call = { url, init };
    calls.push(call);
    const result = handler(call);
    const text = result.text ?? JSON.stringify(result.json ?? {});
    const response: BridgeHttpResponse = {
      ok: (result.status ?? 200) >= 200 && (result.status ?? 200) < 300,
      status: result.status ?? 200,
      text,
      json: async () => { try { return JSON.parse(text); } catch { return null; } }
    };
    return response;
  };
  return { http, calls };
}

test("DevCoreWorkspace lê, escreve e lista pelo servidor", async () => {
  const files = new Map<string, string>([["src/a.ts", "export const a = 1;"]]);
  const { http, calls } = fakeHttp(call => {
    const url = new URL(call.url);
    if (url.pathname === "/fs/read") {
      const path = url.searchParams.get("path") ?? "";
      if (!files.has(path)) return { status: 404, json: { error: `não existe: ${path}` } };
      return { json: { path, content: files.get(path) } };
    }
    if (url.pathname === "/fs/write") {
      const body = JSON.parse(call.init?.body ?? "{}") as { path: string; content: string };
      files.set(body.path, body.content);
      return { json: { ok: true } };
    }
    if (url.pathname === "/fs/list") {
      return { json: { files: [...files.keys()] } };
    }
    throw new Error(`rota inesperada: ${call.url}`);
  });

  const workspace = new DevCoreWorkspace("http://127.0.0.1:9932/", http);

  assert.equal(await workspace.read("src/a.ts"), "export const a = 1;");
  await workspace.write("src/b.ts", "export const b = 2;");
  assert.equal(files.get("src/b.ts"), "export const b = 2;");
  assert.deepEqual(await workspace.listFiles(), ["src/a.ts", "src/b.ts"]);

  await assert.rejects(() => workspace.read("nao-existe.ts"), /não existe/);
  assert.equal(calls[0].url, "http://127.0.0.1:9932/fs/read?path=src%2Fa.ts");
});
