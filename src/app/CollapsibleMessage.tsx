import { useState } from "react";

import MessageContent from "./MessageContent.tsx";

const LIMIT = 1800;

/** Mensagens longas (missões, logs) começam recolhidas para o chat não virar um paredão. */
export default function CollapsibleMessage({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > LIMIT;

  return (
    <div className={isLong && !expanded ? "message-collapsed" : ""}>
      <MessageContent text={isLong && !expanded ? `${text.slice(0, LIMIT)}\n…` : text} />
      {isLong && (
        <button type="button" className="small message-expand" onClick={() => setExpanded(!expanded)}>
          {expanded ? "Recolher" : `Mostrar tudo (${text.length} caracteres)`}
        </button>
      )}
    </div>
  );
}
