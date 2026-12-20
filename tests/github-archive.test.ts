import test from "node:test";
import assert from "node:assert/strict";

import { gunzipBytes, parseTar, readGithubArchive } from "../src/devintelligence/archive.ts";
import { GitHubConnector, type HttpClient, type HttpResponse } from "../src/devintelligence/GitHubConnector.ts";
import { MemoryWorkspace } from "../src/devintelligence/MemoryWorkspace.ts";

function createTar(files: Array<{ path: string; content: Uint8Array }>): Uint8Array {
  const blocks: Uint8Array[] = [];
  const encoder = new TextEncoder();

  for (const file of files) {
    const header = new Uint8Array(512);
    header.set(encoder.encode(file.path), 0);
    header.set(encoder.encode("0000644"), 100);
    header.set(encoder.encode("0000000"), 108);
    header.set(encoder.encode("0000000"), 116);
    header.set(encoder.encode(file.content.length.toString(8).padStart(11, "0") + " "), 124);
    header.set(encoder.encode("00000000000"), 136);
    header.set(encoder.encode("        "), 148);
    header[156] = "0".charCodeAt(0);
    header.set(encoder.encode("ustar"), 257);

    let sum = 0;
    for (const byte of header) sum += byte;
    header.set(encoder.encode(sum.toString(8).padStart(6, "0") + "\0 "), 148);

    blocks.push(header, file.content);
    const padding = (512 - (file.content.length % 512)) % 512;
    if (padding) blocks.push(new Uint8Array(padding));
  }
  blocks.push(new Uint8Array(1024));

  const total = blocks.reduce((size, block) => size + block.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const block of blocks) { out.set(block, offset); offset += block.length; }
  return out;
}

async function gzip(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function sampleArchive(): Uint8Array {
  const encoder = new TextEncoder();
  return createTar([
    { path: "Nexora-IA-main/README.md", content: encoder.encode("# NEXORA") },
    { path: "Nexora-IA-main/src/a.ts", content: encoder.encode("export const a = 1;") },
    { path: "Nexora-IA-main/img.bin", content: new Uint8Array([0, 1, 2, 3]) }
  ]);
}

test("parseTar lê entradas e ignora blocos vazios", () => {
  const entries = parseTar(sampleArchive());
  assert.deepEqual(entries.map(e => e.path), [
    "Nexora-IA-main/README.md",
    "Nexora-IA-main/src/a.ts",
    "Nexora-IA-main/img.bin"
  ]);
});

test("gunzip + readGithubArchive devolve arquivos texto sem a pasta raiz", async () => {
  const compressed = await gzip(sampleArchive());
  const files = await readGithubArchive(compressed);
  assert.deepEqual(Object.keys(files).sort(), ["README.md", "src/a.ts"]);
  assert.equal(files["README.md"], "# NEXORA");
  assert.equal(files["src/a.ts"], "export const a = 1;");
});

test("gunzipBytes aceita dados já compactados", async () => {
  const compressed = await gzip(new TextEncoder().encode("oi"));
  const raw = await gunzipBytes(compressed);
  assert.equal(new TextDecoder().decode(raw), "oi");
});

class FakeHttp implements HttpClient {
  calls: string[] = [];
  async request(url: string): Promise<HttpResponse> {
    this.calls.push(url);
    throw new Error(`não deveria chamar a API: ${url}`);
  }
}

test("importInto baixa o repositório público como arquivo único", async () => {
  const compressed = await gzip(sampleArchive());
  const downloads: string[] = [];
  const http = new FakeHttp();
  const connector = new GitHubConnector({
    tokenProvider: () => null,
    http,
    binaryFetch: async url => {
      downloads.push(url);
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => compressed.buffer.slice(compressed.byteOffset, compressed.byteOffset + compressed.byteLength) as ArrayBuffer
      };
    }
  });
  const workspace = new MemoryWorkspace("teste");
  const result = await connector.importInto(workspace, "Edrim2", "Nexora-IA", undefined, 10);

  assert.equal(result.imported, 2);
  assert.equal(workspace.toJSON()["src/a.ts"], "export const a = 1;");
  assert.deepEqual(http.calls, []); // nenhuma chamada à API do GitHub
  assert.deepEqual(downloads, ["https://codeload.github.com/Edrim2/Nexora-IA/tar.gz/HEAD"]);
});

test("importInto cai no caminho da API quando o arquivo falha", async () => {
  {
    class ApiHttp implements HttpClient {
      calls: Array<{ url: string; method: string }> = [];
      async request(url: string, init: { method: string }): Promise<HttpResponse> {
        this.calls.push({ url, method: init.method });
        const json = (value: unknown) => ({
          ok: true, status: 200, text: JSON.stringify(value),
          json: async () => value
        }) as HttpResponse;
        if (url.endsWith("/repos/Edrim2/Nexora-IA")) {
          return json({ name: "Nexora-IA", full_name: "Edrim2/Nexora-IA", default_branch: "main", owner: { login: "Edrim2" } });
        }
        if (url.includes("/git/trees/main")) {
          return json({ tree: [{ path: "README.md", type: "blob", sha: "1" }] });
        }
        if (url.startsWith("https://raw.githubusercontent.com/")) {
          return { ok: true, status: 200, text: "conteúdo raw", json: async () => null } as HttpResponse;
        }
        throw new Error(url);
      }
    }

    const http = new ApiHttp();
    const connector = new GitHubConnector({
      tokenProvider: () => null,
      http,
      binaryFetch: async () => { throw new Error("sem rede"); }
    });
    const workspace = new MemoryWorkspace("teste");
    const result = await connector.importInto(workspace, "Edrim2", "Nexora-IA", undefined, 10);

    assert.equal(result.imported, 1);
    assert.equal(workspace.toJSON()["README.md"], "conteúdo raw");
    assert.ok(http.calls.some(call => call.url.includes("/git/trees/")));
  }
});

test("appFetchBinary (web) e bytesFromBase64", async () => {
  const { appFetchBinary, bytesFromBase64 } = await import("../src/app/capacitorFetch.ts");

  assert.equal(new TextDecoder().decode(bytesFromBase64("b2zDoQ==")), "olá");

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => new TextEncoder().encode("abc").buffer
  })) as unknown as typeof fetch;
  try {
    const response = await appFetchBinary("https://exemplo/x");
    assert.equal(response.ok, true);
    assert.equal(new TextDecoder().decode(await response.arrayBuffer()), "abc");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
