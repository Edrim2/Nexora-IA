import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  deriveMascotState,
  loadMascotVisible,
  MASCOT_STORAGE_KEY,
  mascotSpeech,
  mascotStateLabel,
  saveMascotVisible,
  type MascotStore
} from "../src/app/mascot.ts";

function fakeStore(initial?: Record<string, string>): MascotStore & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    data,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); }
  };
}

test("deriveMascotState: ociosa, pensando e respondendo", () => {
  assert.equal(deriveMascotState({ loading: false }), "idle");
  assert.equal(deriveMascotState({ loading: false, streamingText: "texto antigo" }), "idle");
  assert.equal(deriveMascotState({ loading: true }), "thinking");
  assert.equal(deriveMascotState({ loading: true, streamingText: "" }), "thinking");
  assert.equal(deriveMascotState({ loading: true, streamingText: "   " }), "thinking");
  assert.equal(deriveMascotState({ loading: true, streamingText: "Olá" }), "responding");
  assert.equal(mascotStateLabel("idle"), "ociosa");
  assert.equal(mascotStateLabel("thinking"), "pensando");
  assert.equal(mascotStateLabel("responding"), "respondendo");
});

test("mascotSpeech muda com o estado e com o contexto", () => {
  assert.match(mascotSpeech("thinking"), /pensar/i);
  assert.match(mascotSpeech("responding"), /resposta/i);
  assert.match(mascotSpeech("idle"), /NEXORA/i);
  assert.match(mascotSpeech("idle", { hasMessages: true }), /por aqui/i);
  assert.match(mascotSpeech("idle", { hasMessages: true, error: true }), /não deu certo/i);
  // Erro não sobrescreve o estado ativo de pensando/respondendo.
  assert.match(mascotSpeech("thinking", { error: true }), /pensar/i);
});

test("visibilidade começa ligada, persiste a escolha e tolera storage quebrado", () => {
  const store = fakeStore();
  assert.equal(loadMascotVisible(store), true);

  saveMascotVisible(false, store);
  assert.equal(store.data.get(MASCOT_STORAGE_KEY), "0");
  assert.equal(loadMascotVisible(store), false);

  saveMascotVisible(true, store);
  assert.equal(store.data.get(MASCOT_STORAGE_KEY), "1");
  assert.equal(loadMascotVisible(store), true);

  assert.equal(loadMascotVisible(fakeStore({ [MASCOT_STORAGE_KEY]: "false" })), false);
  assert.equal(loadMascotVisible(fakeStore({ [MASCOT_STORAGE_KEY]: "lixo" })), true);

  const broken: MascotStore = {
    getItem: () => { throw new Error("bloqueado"); },
    setItem: () => { throw new Error("cheio"); }
  };
  assert.equal(loadMascotVisible(broken), true);
  assert.doesNotThrow(() => saveMascotVisible(false, broken));
});

test("mascote usa o PNG original e aparece como avatar no chat", () => {
  const mascot = readFileSync(new URL("../src/app/Mascot.tsx", import.meta.url), "utf8");
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
  const png = readFileSync(
    new URL("../assets/a_high_resolution_transparent_background_png_sti.png", import.meta.url)
  );

  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.ok(mascot.includes("a_high_resolution_transparent_background_png_sti.png"));
  assert.ok(mascot.includes("data-state={state}"));
  assert.ok(mascot.includes("aria-live=\"polite\""));

  // Avatar no histórico de mensagens e no indicador de digitação/carregamento.
  assert.ok(app.includes("<MascotAvatar size={27} alt=\"\" />"));
  assert.ok(app.includes("import { MascotAvatar, NexoraMascot } from \"./app/Mascot.tsx\""));
  assert.ok(app.includes("deriveMascotState({ loading, streamingText })"));
  assert.ok(app.includes("<NexoraMascot"));
  assert.ok(app.includes("setMascotVisibility"));
  assert.ok(app.includes("aria-label={mascotVisible ? \"Esconder mascote\" : \"Mostrar mascote\"}"));

  // CSS dos três estados + opção de esconder.
  for (const token of [".mascot-avatar", ".mascot-float", ".mascot-bubble", ".mascot-toggle", "[data-state=\"thinking\"]", "[data-state=\"responding\"]"]) {
    assert.ok(css.includes(token), token);
  }
});
