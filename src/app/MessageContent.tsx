import { useState } from "react";
import { Check, Copy } from "lucide-react";

import { parseMessageBlocks } from "./messageBlocks.ts";

/** Renderiza texto com blocos de código preservados e botão de copiar. */
export default function MessageContent({ text }: { text: string }) {
  const blocks = parseMessageBlocks(text);

  return (
    <div className="message-text">
      {blocks.map((block, index) => block.type === "code" ? (
        <CodeBlock key={index} language={block.language} code={block.code} />
      ) : (
        <span key={index} className="message-plain">
          {block.text.split(/(`[^`\n]+`)/g).map((part, partIndex) =>
            part.startsWith("`") && part.endsWith("`") && part.length > 2
              ? <code key={partIndex} className="inline-code">{part.slice(1, -1)}</code>
              : part
          )}
        </span>
      ))}
    </div>
  );
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard indisponível */
    }
  }

  return (
    <div className="code-block">
      <div className="code-block-head">
        <span>{language || "código"}</span>
        <button type="button" className="code-copy" onClick={() => void copy()} aria-label="Copiar código">
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? "copiado" : "copiar"}
        </button>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  );
}
