/**
 * Sonda de execução do jogo no preview.
 *
 * Injeta um script no HTML do iframe que captura erros e conta quadros de
 * animação, enviando o resultado ao app por postMessage. É um teste de
 * execução real (não visual): pega funções inexistentes, exceções e jogo que
 * nem desenha.
 */
export interface ProbeResult {
  frames: number;
  errors: string[];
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

  setInterval(function () {
    parent.postMessage({
      ${JSON.stringify(PROBE_MARKER)}: true,
      frames: frames,
      errors: errors.slice(0, 5)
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

/** Lê a mensagem enviada pelo iframe; devolve null se não for da sonda. */
export function parseProbeMessage(data: unknown): ProbeResult | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record[PROBE_MARKER] !== true) return null;

  const frames = typeof record.frames === "number" && Number.isFinite(record.frames)
    ? Math.max(0, Math.floor(record.frames))
    : 0;
  const errors = Array.isArray(record.errors)
    ? record.errors.filter((item): item is string => typeof item === "string").slice(0, 5)
    : [];

  return { frames, errors };
}

/** Texto de status mostrado no preview. */
export function describeProbe(result: ProbeResult | null): string {
  if (!result) return "Executando…";
  if (result.errors.length > 0) {
    return `Erro no jogo: ${result.errors[0]}`;
  }
  if (result.frames === 0) return "Rodando, mas nenhum quadro desenhado ainda.";
  return `Rodando: ${result.frames} quadros, sem erros.`;
}
