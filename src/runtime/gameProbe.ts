/**
 * Sonda de jogabilidade do preview.
 *
 * Injeta um script no HTML do iframe que:
 *  - captura erros de runtime e promises rejeitadas;
 *  - conta quadros de animação (requestAnimationFrame);
 *  - amostra pixels do canvas (não está preto, quantas cores distintas);
 *  - simula clique em "Iniciar", WASD/Espaço e clique/ação, e compara os pixels
 *    antes/depois para verificar se o jogo responde aos controles (qualquer gênero).
 *
 * É um teste de execução e reação real (não uma IA "olhando" a tela).
 */
export interface CanvasProbe {
  width: number;
  height: number;
  distinctColors?: number;
  nonBlank?: number;
  webgl?: boolean;
  error?: string;
}

export interface InputProbe {
  simulated: boolean;
  started: boolean;
  changedAfterInput: boolean;
}

export interface ProbeResult {
  frames: number;
  errors: string[];
  canvas?: CanvasProbe;
  input?: InputProbe;
  scoreText?: string;
}

export const PROBE_MARKER = "__nexoraProbe";

/** Script injetado (sem dependências, roda no sandbox do iframe). */
export function buildProbeScript(): string {
  return `<script>
(function () {
  var errors = [];
  window.addEventListener("error", function (event) {
    errors.push(String((event && event.message) || (event && event.error) || "erro"));
  });
  window.addEventListener("unhandledrejection", function (event) {
    errors.push("promise: " + String(event && event.reason));
  });

  var frames = 0;
  var raf = window.requestAnimationFrame;
  if (typeof raf === "function") {
    window.requestAnimationFrame = function (callback) {
      return raf.call(window, function (time) {
        frames++;
        return callback(time);
      });
    };
  }

  function canvasEl() { return document.querySelector("canvas"); }

  function sample() {
    var c = canvasEl();
    if (!c) return null;
    var result = { width: c.width || 0, height: c.height || 0 };
    try {
      var ctx = c.getContext("2d");
      if (!ctx || typeof ctx.getImageData !== "function") {
        result.webgl = true;
        return result;
      }
      var colors = {};
      var sig = "";
      var nonBlank = 0;
      var w = Math.max(1, c.width), h = Math.max(1, c.height);
      for (var i = 0; i < 8; i++) {
        for (var j = 0; j < 8; j++) {
          var d = ctx.getImageData(Math.floor(w * (i + 0.5) / 8), Math.floor(h * (j + 0.5) / 8), 1, 1).data;
          var key = d[0] + "," + d[1] + "," + d[2] + "," + d[3];
          colors[key] = 1;
          sig += key + ";";
          if (d[0] || d[1] || d[2]) nonBlank++;
        }
      }
      result.distinctColors = Object.keys(colors).length;
      result.nonBlank = nonBlank;
      result.signature = sig;
    } catch (e) {
      result.error = String(e);
    }
    return result;
  }

  function readScore() {
    var nodes = document.querySelectorAll("span, div, p, h1, h2, text");
    for (var i = 0; i < nodes.length && i < 120; i++) {
      var el = nodes[i];
      var id = String(el.id || "") + " " + String(el.className || "");
      if (/score|pontu|pontos|vida|hp/i.test(id)) {
        var text = String(el.textContent || "").trim().slice(0, 60);
        if (text) return text;
      }
    }
    return "";
  }

  function key(type, code) {
    try {
      var event = new KeyboardEvent(type, { key: code, code: code, bubbles: true });
      (document.activeElement || window).dispatchEvent(event);
      window.dispatchEvent(event);
    } catch (e) {}
  }

  function mouse(type, c) {
    try {
      var rect = c.getBoundingClientRect();
      var event = new MouseEvent(type, {
        bubbles: true, cancelable: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2
      });
      c.dispatchEvent(event);
      document.dispatchEvent(event);
    } catch (e) {}
  }

  var before = null, after = null, started = false, simulated = false;

  function simulateInput() {
    before = sample();
    var buttons = document.querySelectorAll("button, [role=button], a");
    for (var i = 0; i < buttons.length; i++) {
      if (/iniciar|start|jogar|play|começar|comecar/i.test(String(buttons[i].textContent || ""))) {
        try { buttons[i].click(); started = true; } catch (e) {}
        break;
      }
    }
    key("keydown", "KeyW");
    key("keydown", "KeyD");
    key("keydown", "Space");
    var c = canvasEl();
    if (c) {
      mouse("mousedown", c);
      mouse("mouseup", c);
      mouse("click", c);
    }
    simulated = true;
    setTimeout(function () {
      key("keyup", "KeyW");
      key("keyup", "KeyD");
      key("keyup", "Space");
    }, 250);
    setTimeout(function () { after = sample(); }, 700);
  }

  setTimeout(simulateInput, 1000);

  setInterval(function () {
    var current = after || before;
    var clean = current ? {
      width: current.width, height: current.height,
      distinctColors: current.distinctColors,
      nonBlank: current.nonBlank,
      webgl: current.webgl,
      error: current.error
    } : null;
    parent.postMessage({
      ${JSON.stringify(PROBE_MARKER)}: true,
      frames: frames,
      errors: errors.slice(0, 5),
      canvas: clean,
      input: {
        simulated: simulated,
        started: started,
        changedAfterInput: Boolean(before && after && before.signature && after.signature && before.signature !== after.signature)
      },
      scoreText: readScore()
    }, "*");
  }, 1500);
})();
</script>`;
}

/** Injeta a sonda o mais cedo possível (início do head/body) para pegar erros de carga. */
export function injectProbe(html: string): string {
  const script = buildProbeScript();
  const head = html.search(/<head[^>]*>/i);
  if (head !== -1) {
    const end = html.indexOf(">", head) + 1;
    return html.slice(0, end) + script + html.slice(end);
  }
  const body = html.search(/<body[^>]*>/i);
  if (body !== -1) {
    const end = html.indexOf(">", body) + 1;
    return html.slice(0, end) + script + html.slice(end);
  }
  return script + html;
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/** Lê a mensagem enviada pelo iframe; devolve null se não for da sonda. */
export function parseProbeMessage(data: unknown): ProbeResult | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record[PROBE_MARKER] !== true) return null;

  const errors = Array.isArray(record.errors)
    ? record.errors.filter((item): item is string => typeof item === "string").slice(0, 5)
    : [];
  const result: ProbeResult = { frames: num(record.frames), errors };

  if (record.canvas && typeof record.canvas === "object") {
    const canvas = record.canvas as Record<string, unknown>;
    result.canvas = {
      width: num(canvas.width),
      height: num(canvas.height),
      ...(typeof canvas.distinctColors === "number" ? { distinctColors: num(canvas.distinctColors) } : {}),
      ...(typeof canvas.nonBlank === "number" ? { nonBlank: num(canvas.nonBlank) } : {}),
      ...(typeof canvas.webgl === "boolean" ? { webgl: canvas.webgl } : {}),
      ...(typeof canvas.error === "string" ? { error: canvas.error.slice(0, 160) } : {})
    };
  }
  if (record.input && typeof record.input === "object") {
    const input = record.input as Record<string, unknown>;
    result.input = {
      simulated: input.simulated === true,
      started: input.started === true,
      changedAfterInput: input.changedAfterInput === true
    };
  }
  if (typeof record.scoreText === "string" && record.scoreText.trim()) {
    result.scoreText = record.scoreText.trim().slice(0, 60);
  }
  return result;
}

/** Texto de status mostrado no preview, com veredito honesto. */
export function describeProbe(result: ProbeResult | null): string {
  if (!result) return "Executando teste de jogo…";
  if (result.errors.length > 0) return `Erro no jogo: ${result.errors[0]}`;

  const canvas = result.canvas;
  if (canvas?.error) return `Canvas não inspecionável: ${canvas.error}`;
  if (result.frames === 0 && (!canvas || canvas.nonBlank === 0)) {
    return "Nenhum quadro desenhado ainda.";
  }
  if (canvas && canvas.nonBlank === 0) return "Canvas está vazio (preto/transparente).";

  const score = result.scoreText ? ` · ${result.scoreText}` : "";
  if (result.input?.changedAfterInput) {
    return `Jogável: ${result.frames} quadros, ${canvas?.distinctColors ?? "?"} cores, respondeu aos controles${score}.`;
  }
  if (result.input?.simulated) {
    return `Rodando: ${result.frames} quadros, sem erros; reação aos controles não confirmada${score}.`;
  }
  return `Rodando: ${result.frames} quadros, sem erros.`;
}
