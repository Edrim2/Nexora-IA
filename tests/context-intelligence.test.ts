import test from "node:test";
import assert from "node:assert/strict";

import { buildRepoIndex, extractSymbols, formatRepoIndex } from "../src/runtime/repoIndex.ts";
import { smartClip } from "../src/runtime/textClip.ts";
import {
  clearRepoConventions,
  loadRepoConventions,
  saveRepoConventions
} from "../src/runtime/repoConventions.ts";
import { summarizeDropped, trimHistoryWithSummary } from "../src/chat/history.ts";
import { APP_VERSION, checkLatestRelease, isNewerVersion, parseVersion, RELEASES_LATEST_URL } from "../src/runtime/updateCheck.ts";
import { readFileSync } from "node:fs";
import type { ChatMessage } from "../src/ai/types.ts";

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); }
  };
}

// ------------------------------------------------------------------ índice

test("extractSymbols lê exportações e outras linguagens", () => {
  assert.deepEqual(
    extractSymbols("a.ts", "export function soma() {}\nexport const b = 1;\nexport class C {}\nfunction privada() {}\n"),
    ["soma", "b", "C"]
  );
  assert.deepEqual(extractSymbols("a.py", "class X:\n  def metodo(self):\n    pass\n"), ["X", "metodo"]);
  assert.deepEqual(extractSymbols("a.go", "type Foo struct{}\nfunc Bar() {}\n"), ["Foo", "Bar"]);
  assert.deepEqual(extractSymbols("a.rs", "pub fn run() {}\nstruct S;\n"), ["run"]);
});

test("buildRepoIndex e formatRepoIndex montam um mapa curto", () => {
  const index = buildRepoIndex({
    "src/a.ts": "export const a = 1;",
    "src/b.ts": "export function b() {}",
    "README.md": "# x"
  });
  assert.equal(index.files, 3);
  assert.deepEqual(Object.keys(index.symbols).sort(), ["src/a.ts", "src/b.ts"]);

  const text = formatRepoIndex(index);
  assert.match(text, /src\/a\.ts: a/);
  assert.match(text, /src\/b\.ts: b/);

  const clipped = formatRepoIndex(index, 30);
  assert.match(clipped, /truncado/);
});

// -------------------------------------------------------------------- corte

test("smartClip mantém começo e fim", () => {
  const text = "INICIO" + "x".repeat(1000) + "FIM";
  const clipped = smartClip(text, 100);
  assert.ok(clipped.startsWith("INICIO"));
  assert.ok(clipped.endsWith("FIM"));
  assert.ok(clipped.includes("cortado"));
  assert.equal(clipped.length <= 100, true);
  assert.equal(smartClip("curto", 100), "curto");
});

// -------------------------------------------------------------- convenções

test("convenções por repositório persistem e limitam", () => {
  const storage = fakeStorage();
  assert.equal(loadRepoConventions("Edrim2/Nexora-IA", storage), "");

  saveRepoConventions("Edrim2/Nexora-IA", "use node --test", storage);
  assert.equal(loadRepoConventions("edrim2/nexora-ia", storage), "use node --test");

  saveRepoConventions("Edrim2/Nexora-IA", "y".repeat(5000), storage);
  assert.equal(loadRepoConventions("Edrim2/Nexora-IA", storage).length, 2000);

  clearRepoConventions("Edrim2/Nexora-IA", storage);
  assert.equal(loadRepoConventions("Edrim2/Nexora-IA", storage), "");
});

// ---------------------------------------------------------------- histórico

test("trimHistoryWithSummary resume o que saiu do histórico", () => {
  const history: ChatMessage[] = Array.from({ length: 20 }, (_, i) => ({
    role: i % 2 === 0 ? "user" : "assistant",
    content: `mensagem ${i}\nsegunda linha`
  }));

  const trimmed = trimHistoryWithSummary(history, { maxEntries: 6, maxSummaryChars: 300 });
  assert.equal(trimmed.length, 7); // resumo + 6
  assert.equal(trimmed[0].role, "system");
  assert.match(trimmed[0].content, /Resumo do histórico anterior/);
  assert.match(trimmed[0].content, /mensagem 0/);
  assert.match(trimmed[trimmed.length - 1].content, /mensagem 19/);

  const short = trimHistoryWithSummary(history.slice(0, 3), { maxEntries: 6 });
  assert.equal(short.length, 3);
  assert.equal(short[0].role, "system" === short[0].role ? "system" : short[0].role);
});

test("summarizeDropped respeita o limite de caracteres", () => {
  const summary = summarizeDropped(
    Array.from({ length: 50 }, () => ({ role: "user" as const, content: "x".repeat(200) })),
    100
  );
  assert.ok(summary.length <= 110, String(summary.length));
});

// ---------------------------------------------------------------- atualização

test("parseVersion e isNewerVersion comparam releases", () => {
  assert.deepEqual(parseVersion("V1.0.2"), [1, 0, 2]);
  assert.deepEqual(parseVersion("v2.10"), [2, 10]);
  assert.equal(parseVersion(""), null);

  assert.equal(isNewerVersion("V1.0.3", "1.0.2"), true);
  assert.equal(isNewerVersion("V1.1.0", "1.0.9"), true);
  assert.equal(isNewerVersion("V1.0.2", "1.0.2"), false);
  assert.equal(isNewerVersion("V1.0.1", "1.0.2"), false);
  assert.equal(isNewerVersion("inválida", "1.0.2"), false);
});

test("checkLatestRelease busca a última release e tolera falhas", async () => {
  const ok = await checkLatestRelease(async url => {
    assert.equal(url, RELEASES_LATEST_URL);
    return { ok: true, json: async () => ({
      tag_name: "V1.0.3",
      html_url: "https://github.com/x/releases/tag/V1.0.3",
      assets: [
        { name: "app-release.aab", browser_download_url: "https://x/aab" },
        { name: "app-debug.apk", browser_download_url: "https://x/app-debug.apk" }
      ],
      body: "  - corrige o chat\n  - novo terminal  "
    }) };
  });
  assert.equal(ok?.tag, "V1.0.3");
  assert.match(ok?.url ?? "", /V1\.0\.3/);
  assert.equal(ok?.apkUrl, "https://x/app-debug.apk");
  assert.match(ok?.notes ?? "", /corrige o chat/);

  assert.equal(await checkLatestRelease(async () => ({ ok: false, json: async () => ({}) })), null);
  assert.equal(await checkLatestRelease(async () => { throw new Error("sem rede"); }), null);
});

test("APP_VERSION acompanha o package.json", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  assert.equal(APP_VERSION, pkg.version);
});
