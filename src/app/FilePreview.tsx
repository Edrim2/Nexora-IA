import { useEffect, useMemo, useState } from "react";
import { Copy, Download, X } from "lucide-react";

import { fileExtension, fileLabel, formatBytes, isRunnableHtml } from "../runtime/fileKind.ts";
import { htmlAssetStatus, inlineHtmlAssets } from "../runtime/htmlPreview.ts";
import { describeProbe, injectProbe, parseProbeMessage, type ProbeResult } from "../runtime/gameProbe.ts";

export interface PreviewFile {
  path: string;
  content: string;
}

/** Visualizador de arquivo: HTML roda no app (iframe sandbox), o resto vira código. */
export default function FilePreview({
  file,
  files = [],
  onClose
}: {
  file: PreviewFile;
  /** Arquivos irmãos da mesma entrega (CSS/JS referenciados pelo HTML). */
  files?: PreviewFile[];
  onClose: () => void;
}) {
  const runnable = isRunnableHtml(file.path);

  // Embute style.css/script.js para o jogo rodar de verdade no iframe.
  const map = useMemo(() => {
    const value: Record<string, string> = {};
    for (const item of files) value[item.path] = item.content;
    value[file.path] = file.content;
    return value;
  }, [file, files]);

  const rendered = useMemo(
    () => (runnable ? inlineHtmlAssets(file.content, file.path, map) : file.content),
    [file, runnable, map]
  );

  const assets = useMemo(
    () => (runnable ? htmlAssetStatus(file.content, file.path, map) : { embedded: [], missing: [] }),
    [file, runnable, map]
  );

  // Sonda de execução: erros do jogo e quadros desenhados.
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  useEffect(() => { setProbe(null); }, [file.path]);

  useEffect(() => {
    if (!runnable) return;
    const handler = (event: MessageEvent) => {
      const result = parseProbeMessage(event.data);
      if (result) setProbe(result);
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [runnable]);

  function download() {
    try {
      const blob = new Blob([file.content], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.path.split("/").pop() || "arquivo.txt";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { /* noop */ }
  }

  return (
    <div className="modal-scrim" onClick={onClose} role="dialog" aria-modal="true" aria-label={`Arquivo ${file.path}`}>
      <div className="file-preview" onClick={event => event.stopPropagation()}>
        <div className="file-preview-head">
          <div className="file-preview-title">
            <b>{file.path.split("/").pop()}</b>
            <small>{fileLabel(file.path)} · {formatBytes(file.content.length)} · {file.path}</small>
          </div>
          <div className="row">
            <button
              className="tiny"
              title="Copiar"
              aria-label="Copiar arquivo"
              onClick={() => { void navigator.clipboard.writeText(file.content).catch(() => undefined); }}
            >
              <Copy size={12} />
            </button>
            <button className="tiny" title="Baixar" aria-label="Baixar arquivo" onClick={download}>
              <Download size={12} />
            </button>
            <button className="tiny" title="Fechar" aria-label="Fechar" onClick={onClose}>
              <X size={12} />
            </button>
          </div>
        </div>

        {runnable ? (
          <iframe
            className="file-preview-frame"
            title={file.path}
            sandbox="allow-scripts allow-forms allow-modals allow-pointer-lock"
            srcDoc={runnable ? injectProbe(rendered) : rendered}
          />
        ) : (
          <pre className="lab-console file-preview-code">{file.content || "(arquivo vazio)"}</pre>
        )}

        {runnable && (
          <div className="muted small preview-status">
            <span className={probe?.errors.length ? "warn-note" : "ok-note"}>{describeProbe(probe)}</span>
            <span>Rodando em sandbox dentro do app ({fileExtension(file.path)}).</span>
            {assets.embedded.length > 0 && <span>Incluído: {assets.embedded.join(", ")}.</span>}
            {assets.missing.length > 0 && (
              <span className="warn-note">
                Não encontrado: {assets.missing.join(", ")} - o arquivo não foi entregue pela missão.
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
