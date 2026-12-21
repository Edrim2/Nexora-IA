import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** Botão de copiar texto com confirmação curta. */
export default function CopyButton({ text, label = "copiar" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard indisponível */
    }
  }

  return (
    <button type="button" className="message-copy" onClick={() => void copy()} aria-label="Copiar mensagem">
      {copied ? <Check size={11} /> : <Copy size={11} />}
      {copied ? "copiado" : label}
    </button>
  );
}
