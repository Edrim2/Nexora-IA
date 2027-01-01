import { useEffect, useRef, useState } from "react";
import { FileCode2 } from "lucide-react";

/**
 * Painel de código ao vivo das missões de construção.
 *
 * O construtor web transmite os tokens do arquivo que a IA está escrevendo;
 * aqui mostramos o código chegando (como o Claude/Copilot mostram), com
 * auto-scroll. As cercas ```html/```js do modelo são removidas da exibição.
 */
export function cleanStreamCode(raw: string): string {
  return (raw ?? "")
    .replace(/```[a-zA-Z0-9]*\n?/g, "")
    .replace(/```/g, "");
}

export function LiveCodePanel({ file, text }: { file: string; text: string }) {
  const bodyRef = useRef<HTMLPreElement | null>(null);

  const clean = cleanStreamCode(text);
  const lines = clean ? clean.split("\n").length : 0;

  useEffect(() => {
    const element = bodyRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [text]);

  return (
    <div className="live-code-panel" aria-label={`Gerando arquivo ${file}`}>
      <div className="live-code-head">
        <span className="live-code-dot" aria-hidden="true" />
        <FileCode2 size={12} />
        <b title={file}>{file}</b>
        <span className="live-code-meta">{lines > 0 ? `${lines} linhas · ` : ""}ao vivo</span>
      </div>
      <pre ref={bodyRef} className="live-code-body">
        {clean}
        <span className="stream-caret" aria-hidden="true" />
      </pre>
    </div>
  );
}

/** Cronômetro simples do turno em andamento (atualiza a cada segundo). */
export function LiveTimer({ since }: { since: number }) {
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.floor((Date.now() - since) / 1000)));

  useEffect(() => {
    const id = window.setInterval(() => {
      setSeconds(Math.max(0, Math.floor((Date.now() - since) / 1000)));
    }, 1000);
    return () => window.clearInterval(id);
  }, [since]);

  return (
    <span className="live-timer" title="Tempo de trabalho da NEXORA">
      · {seconds}s
    </span>
  );
}
