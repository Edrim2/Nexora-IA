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
  const [state, setState] = useState<LinuxVmState>(() => linuxVm.getState());
  const [pushing, setPushing] = useState(false);
  const [pulling, setPulling] = useState(false);

  useEffect(() => {
    const term = new XTerm({
      theme: {
        background: "#050708",
        foreground: "#d8e7e3",
        cursor: "#7cf7d4",
        cursorAccent: "#050708",
        selectionBackground: "#1f4a3f"
      },
      fontSize: 12,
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
      term.focus();
    }

    const onData = term.onData((data) => {
      // xterm envia \r para Enter; o shell do Buildroot aceita \n/\r.
      linuxVm.write(data === "\r" ? "\n" : data);
    });

    const onResize = () => { try { fit.fit(); } catch { /* noop */ } };
    window.addEventListener("resize", onResize);

    linuxVm.setSerialWriter((data: string) => { term.write(data); });
    const unsubscribe = linuxVm.subscribe(next => {
      setState(next);
      if (next.status === "error") console.error("NEXORA Linux VM:", next.bootError);
    });

    void linuxVm.boot().catch(() => { /* erro registrado em estado */ });

    return () => {
      unsubscribe();
      onData.dispose();
      window.removeEventListener("resize", onResize);
      linuxVm.setSerialWriter(null);
      try { term.dispose(); } catch { /* ignorar */ }
      termRef.current = null;
    };
  }, []);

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
