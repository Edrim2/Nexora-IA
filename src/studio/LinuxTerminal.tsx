import { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { linuxVm, type LinuxVmState } from "./linuxVm.ts";
import type { Project } from "./projects.ts";

export interface LinuxTerminalProps {
  project: Project | null;
  onFilesPulled?: (files: Record<string, string>) => void;
}

const TERMINAL_THEME = {
  background: "#0a0a12",
  foreground: "#d8d4e8",
  cursor: "#ff6b00",
  cursorAccent: "#0a0a12",
  selectionBackground: "#6d4bd8",
  lineHighlight: "#1c1830",
  scrollback: "#0a0a12"
};

export function LinuxTerminal({ project, onFilesPulled }: LinuxTerminalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [state, setState] = useState<LinuxVmState>(() => linuxVm.getState());
  const [pushing, setPushing] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [fontSize, setFontSize] = useState(12);
  const [clipboardNote, setClipboardNote] = useState("");

  useEffect(() => {
    const term = new XTerm({
      theme: {
        background: "#050708",
        foreground: "#d8e7e3",
        cursor: "#7cf7d4",
        cursorAccent: "#050708",
        selectionBackground: "#1f4a3f"
      },
      fontSize,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      cursorBlink: true,
      convertEol: true,
      scrollback: 5000
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);

    const el = containerRef.current;
    if (el) {
      term.open(el);
      fit.fit();
      fitRef.current = fit;
      term.focus();
    }

    const onData = term.onData((data) => {
      // xterm envia \r para Enter; o shell do Buildroot aceita \n/\r.
      linuxVm.write(data === "\r" ? "\n" : data);
    });

    const onResize = () => { try { fit.fit(); } catch { /* noop */ } };
    window.addEventListener("resize", onResize);

    // Reaproveita o buffer da VM: ao remontar a aba, o histórico continua visível.
    const previousOutput = linuxVm.getState().output;
    if (previousOutput) {
      term.write(previousOutput.slice(-40000));
    }

    linuxVm.setSerialWriter((data: string) => { term.write(data); });
    const unsubscribe = linuxVm.subscribe(next => {
      setState(next);
      if (next.status === "error") console.error("NEXORA Linux VM:", next.bootError);
    });

    let observer: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(onResize);
      observer.observe(el);
    }

    void linuxVm.boot().catch(() => { /* erro registrado em estado */ });

    return () => {
      unsubscribe();
      onData.dispose();
      observer?.disconnect();
      window.removeEventListener("resize", onResize);
      linuxVm.setSerialWriter(null);
      try { term.dispose(); } catch { /* ignorar */ }
      termRef.current = null;
    };
  }, []);

  // Fonte ajustável em tempo real.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = fontSize;
    try { fitRef.current?.fit(); } catch { /* noop */ }
  }, [fontSize]);

  const booted = state.booted && state.status !== "error";

  async function handlePush() {
    if (!project || pushing) return;
    setPushing(true);
    try {
      await linuxVm.pushProjectToVm({ ...project.files });
    } finally {
      setPushing(false);
    }
  }

  async function handlePull() {
    if (!project || pulling) return;
    setPulling(true);
    try {
      const files = await linuxVm.pullFromVm();
      onFilesPulled?.(files);
    } finally {
      setPulling(false);
    }
  }

  return (
    <div className="linux-terminal">
      <div className="panel-head">
        <b>Linux virtual · terminal</b>
        <span className="muted small">v86 / WebAssembly · Buildroot · serial · 9p</span>
      </div>

      <div className="linux-toolbar">
        <button className="primary small" disabled={!booted} onClick={() => { void linuxVm.stop().then(() => linuxVm.boot()); }}>
          {booted ? "Reiniciar Linux" : "Iniciar Linux"}
        </button>
        <button className="small" disabled={!booted} onClick={() => linuxVm.write("\u0003")} title="Interromper (Ctrl+C)">
          Ctrl+C
        </button>
        <button className="small" onClick={() => { termRef.current?.clear(); }}>
          Limpar
        </button>
        <button
          className="small"
          onClick={() => {
            const selection = termRef.current?.getSelection() ?? "";
            if (!selection) { setClipboardNote("Selecione um texto no terminal primeiro."); return; }
            navigator.clipboard.writeText(selection)
              .then(() => setClipboardNote("Seleção copiada."))
              .catch(() => setClipboardNote("Não foi possível copiar."));
          }}
        >
          Copiar
        </button>
        <button
          className="small"
          onClick={() => {
            if (!navigator.clipboard?.readText) { setClipboardNote("Use o colar do teclado (toque longo)."); return; }
            navigator.clipboard.readText()
              .then(text => { if (text) linuxVm.write(text); setClipboardNote(""); })
              .catch(() => setClipboardNote("Permissão de colar negada; use o teclado."));
          }}
        >
          Colar
        </button>
        <button className="small" onClick={() => setFontSize(size => Math.max(9, size - 1))} title="Diminuir fonte">A−</button>
        <button className="small" onClick={() => setFontSize(size => Math.min(20, size + 1))} title="Aumentar fonte">A+</button>
        <button className="small" disabled={!project || pushing} onClick={() => void handlePush()}>
          {pushing ? "Enviando…" : "Enviar projeto"}
        </button>
        <button className="small" disabled={!project || pulling} onClick={() => void handlePull()}>
          {pulling ? "Lendo…" : "Puxar do Linux"}
        </button>
        <button className="small" disabled={pulling} onClick={() => linuxVm.persistVmWorkspace()}>
          Salvar workspace
        </button>
        <span className="muted small">Status: {state.status}{state.bootError ? ` · ${state.bootError}` : ""}</span>
        {clipboardNote && <span className="muted small">{clipboardNote}</span>}
      </div>

      <div
        ref={containerRef}
        className="terminal-container"
        data-nexora-terminal=""
        role="application"
        aria-label="Terminal Linux"
      />
    </div>
  );
}
