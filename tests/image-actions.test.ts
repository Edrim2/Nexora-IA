import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { buildImageEditUrl, buildImageGenerationUrl, IMAGE_EDIT_MODEL } from "../src/ai/images.ts";
import {
  addImageHistory,
  clearImageHistory,
  dataUrlMime,
  dataUrlToBytes,
  imageFileName,
  imageHistoryStorage,
  imageUrlToDataUrl,
  loadImageHistory,
  MAX_IMAGE_HISTORY,
  removeImageHistory
} from "../src/ai/imageHistory.ts";

function fakeStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); }
  };
}

test("buildImageGenerationUrl cria URL normal e URL de edição com referência", () => {
  const url = buildImageGenerationUrl("um gato", { width: 512, height: 512, seed: 7 });
  assert.match(url, /^https:\/\/image\.pollinations\.ai\/prompt\/um%20gato\?/);
  assert.match(url, /model=flux/);
  assert.doesNotMatch(url, /image=/);

  const edit = buildImageEditUrl("fundo azul", "https://image.pollinations.ai/prompt/gato?seed=1", { width: 512, height: 512, seed: 9 });
  assert.match(edit, /model=kontext/);
  assert.match(edit, new RegExp(`image=${encodeURIComponent("https://image.pollinations.ai/prompt/gato?seed=1")}`));
  assert.equal(IMAGE_EDIT_MODEL, "kontext");

  const withRef = buildImageGenerationUrl("sorriso", { referenceImage: "https://exemplo.com/img.png" });
  assert.match(withRef, /model=kontext/);
  assert.match(withRef, /image=https%3A%2F%2Fexemplo\.com%2Fimg\.png/);
});

test("buildImageGenerationUrl rejeita prompt vazio ou referência não pública", () => {
  assert.throws(() => buildImageGenerationUrl("   "));
  assert.throws(() => buildImageGenerationUrl("editar", { referenceImage: "data:image/png;base64,AAAA" }));
});

test("imageFileName gera slug sem acento e extensão por MIME", () => {
  assert.equal(imageFileName("Robô desenhando, à noite!", "image/png"), "nexora-robo-desenhando-a-noite.png");
  assert.equal(imageFileName("   ", "image/jpeg"), "nexora-imagem.jpg");
  assert.equal(imageFileName("teste", "image/webp"), "nexora-teste.webp");
});

test("dataUrlToBytes e dataUrlMime decodificam base64", () => {
  const dataUrl = "data:image/png;base64," + Buffer.from([1, 2, 3, 4]).toString("base64");
  assert.equal(dataUrlMime(dataUrl), "image/png");
  const decoded = dataUrlToBytes(dataUrl);
  assert.equal(decoded.mime, "image/png");
  assert.deepEqual(Array.from(decoded.bytes), [1, 2, 3, 4]);
  assert.throws(() => dataUrlToBytes("data:image/png,abc"));
});

test("imageUrlToDataUrl baixa e converte para data URL; data URL passa direto", async () => {
  const already = "data:image/png;base64,AAAA";
  assert.equal(await imageUrlToDataUrl(already, async () => { throw new Error("não deve buscar"); }), already);

  const bytes = new Uint8Array([9, 8, 7]);
  const fakeFetch = (async () => ({
    ok: true,
    status: 200,
    blob: async () => ({ type: "image/jpeg", arrayBuffer: async () => bytes.buffer })
  })) as unknown as typeof fetch;
  const converted = await imageUrlToDataUrl("https://exemplo.com/a.jpg", fakeFetch);
  assert.equal(converted, `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`);

  const badFetch = (async () => ({ ok: false, status: 404 })) as unknown as typeof fetch;
  await assert.rejects(() => imageUrlToDataUrl("https://exemplo.com/a.jpg", badFetch), /HTTP 404/);
});

test("histórico de imagens adiciona, deduplica por URL, limita e remove", () => {
  const store = fakeStore();
  const added = addImageHistory({ prompt: "primeira imagem", url: "https://img/1", aspectId: "square", model: "flux" }, store);
  assert.equal(added.length, 1);
  assert.ok(added[0].id.startsWith("img-"));

  addImageHistory({ prompt: "segunda", url: "https://img/2", aspectId: "landscape", model: "flux" }, store);
  const deduped = addImageHistory({ prompt: "primeira de novo", url: "https://img/1", aspectId: "square", model: "flux" }, store);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[deduped.length - 1].prompt, "primeira de novo");
  assert.equal(deduped.filter(item => item.url === "https://img/1").length, 1);

  const edited = addImageHistory({
    prompt: "edição",
    url: "https://img/3",
    sourceUrl: "https://img/1",
    aspectId: "square",
    model: IMAGE_EDIT_MODEL
  }, store);
  assert.equal(edited[edited.length - 1].sourceUrl, "https://img/1");

  for (let i = 0; i < MAX_IMAGE_HISTORY + 5; i += 1) {
    addImageHistory({ prompt: `imagem ${i}`, url: `https://img/many-${i}`, aspectId: "square", model: "flux" }, store);
  }
  const full = loadImageHistory(store);
  assert.equal(full.length, MAX_IMAGE_HISTORY);
  assert.equal(full[full.length - 1].url, `https://img/many-${MAX_IMAGE_HISTORY + 4}`);

  const removed = removeImageHistory(full[full.length - 1].id, store);
  assert.equal(removed.length, MAX_IMAGE_HISTORY - 1);

  clearImageHistory(store);
  assert.deepEqual(loadImageHistory(store), []);
});

test("histórico ignora entradas inválidas e armazenamento corrompido", () => {
  const store = imageHistoryStorage();
  store.setItem("nexora.image.history.v1", "{ não é json");
  assert.deepEqual(loadImageHistory(store), []);

  store.setItem("nexora.image.history.v1", JSON.stringify([
    { prompt: "ok", url: "https://img/ok" },
    { prompt: "", url: "https://img/sem-prompt" },
    { prompt: "javascript", url: "javascript:alert(1)" },
    "inválido"
  ]));
  const list = loadImageHistory(store);
  assert.equal(list.length, 1);
  assert.equal(list[0].url, "https://img/ok");
  assert.equal(list[0].model, "flux");
  assert.equal(list[0].aspectId, "square");
});

test("plugin nativo Media está registrado e sem permissão de armazenamento extra", () => {
  const main = readFileSync(new URL("../native/android/MainActivity.java", import.meta.url), "utf8");
  assert.match(main, /registerPlugin\(MediaPlugin\.class\)/);
  const plugin = readFileSync(new URL("../native/android/MediaPlugin.kt", import.meta.url), "utf8");
  assert.match(plugin, /@CapacitorPlugin\(name = "Media"\)/);
  assert.match(plugin, /fun saveImage\(call: PluginCall\)/);
  assert.match(plugin, /fun shareImage\(call: PluginCall\)/);
  assert.match(plugin, /MediaStore\.Images\.Media\.EXTERNAL_CONTENT_URI/);
  assert.match(plugin, /RELATIVE_PATH/);
  const prepare = readFileSync(new URL("../scripts/prepare-android.mjs", import.meta.url), "utf8");
  assert.match(prepare, /registerPlugin\(MediaPlugin\.class\)/);
});
