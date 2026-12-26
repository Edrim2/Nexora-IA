import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";

import { parseMessageBlocks } from "./messageBlocks.ts";

/** Renderiza texto com blocos de código preservados e formatação leve. */
export default function MessageContent({ text }: { text: string }) {
  const blocks = parseMessageBlocks(text);

  return (
    <div className="message-text">
      {blocks.map((block, index) => block.type === "code" ? (
        <CodeBlock key={index} language={block.language} code={block.code} />
      ) : (
        <div key={index} className="message-plain">
          {renderRichText(block.text)}
        </div>
      ))}
    </div>
  );
}

function renderRichText(text: string): ReactNode[] {
  // Divide em linhas para respeitar quebras e listas simples.
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let list: ReactNode[] = [];
  let listKind: "ul" | "ol" | null = null;

  const flushList = (key: string) => {
    if (!list.length || !listKind) return;
    if (listKind === "ol") out.push(<ol key={key} className="msg-list">{list}</ol>);
    else out.push(<ul key={key} className="msg-list">{list}</ul>);
    list = [];
    listKind = null;
  };

  lines.forEach((line, i) => {
    const ul = line.match(/^\s*[-*]\s+(.*)$/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ul) {
      if (listKind && listKind !== "ul") flushList(`l-${i}`);
      listKind = "ul";
      list.push(<li key={i}>{renderInline(ul[1])}</li>);
      return;
    }
    if (ol) {
      if (listKind && listKind !== "ol") flushList(`l-${i}`);
      listKind = "ol";
      list.push(<li key={i}>{renderInline(ol[1])}</li>);
      return;
    }
    flushList(`l-${i}`);
    if (line.trim() === "") {
      out.push(<div key={i} className="msg-spacer" />);
      return;
    }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      const Tag = h[1].length === 1 ? "h3" : h[1].length === 2 ? "h4" : "h5";
      out.push(<Tag key={i} className="msg-heading">{renderInline(h[2])}</Tag>);
      return;
    }
    out.push(<p key={i} className="msg-p">{renderInline(line)}</p>);
  });
  flushList("l-end");
  return out;
}

function renderInline(text: string): ReactNode[] {
  // links, inline code, bold
  const parts = text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]]+\]\(https?:\/\/[^)]+\)|https?:\/\/[^\s)]+)/g);
  return parts.filter((part) => part !== undefined && part !== "").map((part, i) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return <code key={i} className="inline-code">{part.slice(1, -1)}</code>;
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    const mdLink = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (mdLink) {
      return <a key={i} href={mdLink[2]} target="_blank" rel="noreferrer">{mdLink[1]}</a>;
    }
    if (/^https?:\/\/[^\s)]+$/.test(part)) {
      const label = part.length > 52 ? part.slice(0, 49) + "…" : part;
      return <a key={i} href={part} target="_blank" rel="noreferrer">{label}</a>;
    }
    return <span key={i}>{part}</span>;
  });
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
        <span className="code-lang">{language || "código"}</span>
        <button type="button" className="code-copy" onClick={() => void copy()} aria-label="Copiar código">
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? "Copiado" : "Copiar"}
        </button>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  );
}
