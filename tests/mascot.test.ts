import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  clampMascotPoint,
  deriveMascotExpression,
  deriveMascotState,
  inferMascotExpression,
  mascotExpressionSprite,
  initialMascotPoint,
  loadMascotVisible,
  MASCOT_SLEEP_AFTER_MS,
  MASCOT_STORAGE_KEY,
  mascotBounds,
  mascotExpressionLabel,
  mascotExpressionSpeech,
  mascotFigureSize,
  mascotSpeech,
  mascotStateLabel,
  mascotViewForDirection,
  nextMascotStep,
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

test("inferMascotExpression entende o tom das mensagens em português e inglês", () => {
  assert.equal(inferMascotExpression("Oi, tudo bem?"), "happy");
  assert.equal(inferMascotExpression("Muito obrigado, amei!"), "happy");
  assert.equal(inferMascotExpression("Deu certo, consegui!"), "excited");
  assert.equal(inferMascotExpression("Corrija um erro no meu código"), "focused");
  assert.equal(inferMascotExpression("Crie uma imagem de um gato"), "excited");
  assert.equal(inferMascotExpression("Não consegui, deu errado"), "worried");
  assert.equal(inferMascotExpression("Uau, sério?"), "surprised");
  assert.equal(inferMascotExpression("Como funciona isso?"), "curious");
  assert.equal(inferMascotExpression("Hello, thank you!"), "happy");
  assert.equal(inferMascotExpression("Fix this bug in the build"), "focused");
  assert.equal(inferMascotExpression("   "), null);
  assert.equal(inferMascotExpression("texto totalmente neutro"), null);
});

test("deriveMascotExpression prioriza erro, turno, reação e sono", () => {
  assert.equal(deriveMascotExpression({ loading: false, error: true }), "worried");
  assert.equal(deriveMascotExpression({ loading: true }), "curious");
  assert.equal(deriveMascotExpression({ loading: true, streamingText: "Olá" }), "focused");
  assert.equal(deriveMascotExpression({ loading: true, userText: "Crie uma imagem" }), "excited");
  assert.equal(deriveMascotExpression({ loading: true, userText: "Corrija um erro no código" }), "focused");
  assert.equal(deriveMascotExpression({ loading: true, userText: "Oi", reaction: "worried" }), "happy");
  assert.equal(deriveMascotExpression({ loading: true, userText: "Oi", streamingText: "Olá" }), "happy");
  assert.equal(deriveMascotExpression({ loading: false, reaction: "happy" }), "happy");
  assert.equal(
    deriveMascotExpression({ loading: false, idleForMs: MASCOT_SLEEP_AFTER_MS }),
    "sleepy"
  );
  assert.equal(deriveMascotExpression({ loading: false, idleForMs: 1000 }), "calm");
});

test("cada expressão tem rótulo e fala curta; calma reaproveita a fala padrão", () => {
  const expressions = ["calm", "happy", "curious", "focused", "surprised", "excited", "worried", "sleepy"] as const;
  for (const expression of expressions) {
    assert.ok(mascotExpressionLabel(expression).length > 2);
    if (expression === "calm") {
      assert.equal(mascotExpressionSpeech(expression), null);
    } else {
      assert.ok((mascotExpressionSpeech(expression) ?? "").length > 4);
    }
  }
  assert.match(mascotExpressionSpeech("happy") ?? "", /feliz/i);
  assert.match(mascotExpressionSpeech("focused", "responding") ?? "", /resposta/i);
  assert.match(mascotExpressionSpeech("curious", "thinking") ?? "", /pensar/i);
  assert.match(mascotExpressionSpeech("happy", "thinking") ?? "", /Adorei/i);
  assert.match(mascotExpressionSpeech("excited", "responding") ?? "", /resposta/i);
  assert.match(mascotExpressionSpeech("sleepy") ?? "", /Zzz/i);
});

test("mascotBounds mantém a mascote e o balão dentro da tela", () => {
  for (const view of [{ width: 1024, height: 768 }, { width: 1366, height: 768 }, { width: 360, height: 640 }, { width: 640, height: 360 }]) {
    const bounds = mascotBounds(view);
    assert.ok(bounds.minX < bounds.maxX, `minX < maxX em ${view.width}x${view.height}`);
    assert.ok(bounds.minY <= bounds.maxY, `minY <= maxY em ${view.width}x${view.height}`);
    assert.ok(bounds.minX >= 70, "margem lateral para o balão");
    assert.ok(bounds.maxX <= view.width - 70, "não sai pela direita");
    assert.ok(bounds.minY >= 140, "fica abaixo da barra superior");
    const half = mascotFigureSize(view.width) / 2;
    assert.ok(bounds.maxY + half <= view.height - 120, "não cobre o compositor");
  }
  assert.equal(mascotFigureSize(360), 78);
  assert.equal(mascotFigureSize(1024), 96);
  assert.equal(mascotFigureSize(1440), 112);
});

test("initialMascotPoint e clampMascotPoint respeitam os limites", () => {
  const view = { width: 1024, height: 768 };
  const bounds = mascotBounds(view);
  const start = initialMascotPoint(view);
  assert.equal(start.x, bounds.maxX);
  assert.equal(start.y, bounds.maxY);

  assert.deepEqual(clampMascotPoint({ x: -500, y: -500 }, view), { x: bounds.minX, y: bounds.minY });
  assert.deepEqual(clampMascotPoint({ x: 9999, y: 9999 }, view), { x: bounds.maxX, y: bounds.maxY });
});

test("nextMascotStep caminha dentro dos limites, vira para o lado certo e tem duração limitada", () => {
  const view = { width: 1024, height: 768 };
  const bounds = mascotBounds(view);
  const start = { x: bounds.maxX, y: bounds.maxY };

  // rng sempre 0 -> canto superior esquerdo: anda para a esquerda e demora o máximo.
  const left = nextMascotStep(start, view, () => 0);
  assert.equal(left.x, bounds.minX);
  assert.equal(left.y, bounds.minY);
  assert.equal(left.facing, "left");
  assert.equal(left.direction, "left");
  assert.ok(left.durationMs >= 1200 && left.durationMs <= 6500);

  // rng quase 1 -> canto inferior direito a partir da esquerda: anda para a direita.
  const right = nextMascotStep({ x: bounds.minX, y: bounds.minY }, view, () => 0.999999);
  assert.ok(right.x <= bounds.maxX && right.x > bounds.maxX - 1);
  assert.equal(right.facing, "right");
  assert.equal(right.direction, "right");
  assert.ok(right.durationMs >= 1200 && right.durationMs <= 6500);

  // Tela alta e estreita: o deslocamento vertical domina -> sobe (vista de costas).
  const tallView = { width: 360, height: 900 };
  const tallBounds = mascotBounds(tallView);
  const up = nextMascotStep({ x: tallBounds.maxX, y: tallBounds.maxY }, tallView, () => 0);
  assert.equal(up.direction, "up");
  assert.equal(mascotViewForDirection(up.direction), "back");

  // E descendo na mesma tela -> vista frontal.
  const down = nextMascotStep({ x: tallBounds.minX, y: tallBounds.minY }, tallView, () => 0.999999);
  assert.equal(down.direction, "down");
  assert.equal(mascotViewForDirection(down.direction), "front");

  // Em telas pequenas continua dentro da área segura.
  const smallView = { width: 360, height: 640 };
  const smallBounds = mascotBounds(smallView);
  const step = nextMascotStep(initialMascotPoint(smallView), smallView, () => 0.5);
  assert.ok(step.x >= smallBounds.minX && step.x <= smallBounds.maxX);
  assert.ok(step.y >= smallBounds.minY && step.y <= smallBounds.maxY);
});

test("mascotBounds com floorY fixa a mascote sobre a barrinha do chat", () => {
  const view = { width: 1024, height: 768, floorY: 700 };
  const bounds = mascotBounds(view);
  assert.equal(bounds.minY, 700);
  assert.equal(bounds.maxY, 700);
  assert.ok(bounds.minX < bounds.maxX);

  // Andando com floorY: só varia o X, direção sempre horizontal.
  const step = nextMascotStep({ x: bounds.maxX, y: 700 }, view, () => 0);
  assert.equal(step.y, 700);
  assert.equal(step.direction, "left");

  const clamped = clampMascotPoint({ x: 500, y: 100 }, view);
  assert.equal(clamped.y, 700);
});

test("frames do ciclo de caminhada existem como PNG", () => {
  for (const i of [1, 2, 3, 4]) {
    const frame = readFileSync(new URL(`../assets/mascot/walk-side-${i}.png`, import.meta.url));
    assert.equal(frame.subarray(1, 4).toString(), "PNG", `walk-side-${i}`);
    assert.ok(frame.length > 10_000, `walk-side-${i} não está vazio`);
  }
});

test("pack de expressões mapeia cada reação da NEXORA para um sprite", () => {
  assert.equal(mascotExpressionSprite("calm"), null);
  assert.equal(mascotExpressionSprite("happy"), "happy");
  assert.equal(mascotExpressionSprite("excited"), "excited");
  assert.equal(mascotExpressionSprite("surprised"), "surprised");
  assert.equal(mascotExpressionSprite("curious"), "confused");
  assert.equal(mascotExpressionSprite("focused"), "smug");
  assert.equal(mascotExpressionSprite("worried"), "crying");
  assert.equal(mascotExpressionSprite("sleepy"), "sleepy");

  const mascot = readFileSync(new URL("../src/app/Mascot.tsx", import.meta.url), "utf8");
  for (const slug of ["happy", "excited", "surprised", "confused", "smug", "crying", "sleepy"]) {
    const sprite = readFileSync(new URL(`../assets/mascot/expr-${slug}.png`, import.meta.url));
    assert.equal(sprite.subarray(1, 4).toString(), "PNG", slug);
    assert.ok(mascot.includes(`assets/mascot/expr-${slug}.png`), slug);
  }
  assert.ok(mascot.includes("EXPR_SRC"));
  assert.ok(mascot.includes("mascotExpressionSprite(expression)"));
  assert.ok(mascot.includes("data-expression-sprite={exprSprite ?? \"\"}"));
});

test("mascote usa o PNG original, anda pela tela e expressa emoções", () => {
  const mascot = readFileSync(new URL("../src/app/Mascot.tsx", import.meta.url), "utf8");
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
  const png = readFileSync(
    new URL("../assets/a_high_resolution_transparent_background_png_sti.png", import.meta.url)
  );

  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.ok(mascot.includes("a_high_resolution_transparent_background_png_sti.png"));
  assert.ok(mascot.includes("data-state={state}"));
  assert.ok(mascot.includes("data-expression={expression}"));
  assert.ok(mascot.includes("data-walking={walking ? \"true\" : \"false\"}"));
  assert.ok(mascot.includes("aria-live=\"polite\""));
  assert.ok(mascot.includes("onClick={onBoop}"));
  assert.ok(mascot.includes("nextMascotStep"));
  assert.ok(mascot.includes("mascotExpressionSpeech"));
  assert.ok(mascot.includes("mascotViewForDirection(step.direction)"));
  assert.ok(mascot.includes("data-view={shownView}"));
  assert.ok(mascot.includes("mascot-shadow"));
  assert.ok(mascot.includes("WALK_SIDE_FRAMES"));
  assert.ok(mascot.includes("data-walk-frame"));
  assert.ok(mascot.includes("data-stepping"));
  assert.ok(mascot.includes("setStepping(true)"));
  assert.ok(mascot.includes("mascotFloorY"));
  assert.ok(mascot.includes("querySelector(\".composer\")"));
  for (const i of [1, 2, 3, 4]) {
    assert.ok(mascot.includes(`assets/mascot/walk-side-${i}.png`), `walk-side-${i}`);
  }

  // Sprites direcionais do pack (frente, 3/4, lado, costas) existem e são PNG.
  for (const view of ["front", "three-quarter", "side", "back"]) {
    const sprite = readFileSync(new URL(`../assets/mascot/${view}.png`, import.meta.url));
    assert.equal(sprite.subarray(1, 4).toString(), "PNG", view);
    assert.ok(mascot.includes(`assets/mascot/${view}.png`), view);
  }
  assert.equal(mascotViewForDirection("left"), "side");
  assert.equal(mascotViewForDirection("right"), "side");
  assert.equal(mascotViewForDirection("up"), "back");
  assert.equal(mascotViewForDirection("down"), "front");

  // Avatar no histórico de mensagens e no indicador de digitação/carregamento.
  assert.ok(app.includes("<MascotAvatar size={27} alt=\"\" />"));
  assert.ok(app.includes("expression={mascotExpression}"));
  assert.ok(app.includes("deriveMascotExpression({"));
  assert.ok(app.includes("inferMascotExpression(result.text)"));
  assert.ok(app.includes("onBoop={boopMascot}"));
  assert.ok(app.includes("setMascotVisibility"));
  assert.ok(app.includes("aria-label={mascotVisible ? \"Esconder mascote\" : \"Mostrar mascote\"}"));
  assert.ok(app.includes("mascotExpression === \"calm\" && mascotState === \"idle\""), "balão some quando ociosa e calma");
  assert.ok(app.includes("visible={mascotVisible && section === \"chat\"}"), "mascote só aparece/conversa na tela do chat, sobre a barrinha");

  // CSS dos estados, expressões, caminhada, efeitos e opção de esconder.
  for (const token of [
    ".mascot-avatar", ".mascot-float", ".mascot-bubble", ".mascot-toggle", ".mascot-blush", ".mascot-fx",
    "data-expression=\"happy\"", "data-expression=\"curious\"", "data-expression=\"focused\"",
    "data-expression=\"excited\"", "data-expression=\"surprised\"", "data-expression=\"worried\"",
    "data-expression=\"sleepy\"", "mascot-walk", "flip-right", ".mascot-shadow", "mascot-shadow-pulse", "expr-bust", ".stepping"
  ]) {
    assert.ok(css.includes(token), token);
  }
});
