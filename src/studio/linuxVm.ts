/**
 * NEXORA Linux VM — emulador serial (v86) + gerenciamento do workspace virtual.
 *
 * Usa o emulador x86 em WebAssembly (v86) com o guest Linux (Buildroot/busybox)
 * exposto via serial port. Um filesystem virtual 9p dá acesso ao workspace
 * dentro do guest; o estado dos arquivos é persistido pelo app (localStorage).
 */
import {
  LINUX_WORKSPACE_KEY,
  decodeWorkspace,
  encodeWorkspace,
  normalizeWorkspacePath
} from "./linuxWorkspace.ts";
import { markerPattern, stripAnsi, stripCommandEcho } from "./serialOutput.ts";

export type LinuxVmStatus = "idle" | "loading" | "booting" | "ready" | "stopping" | "error";

export interface LinuxVmState {
  status: LinuxVmStatus;
  booted: boolean;
  bootError: string | null;
  output: string;
}

interface SerialLike {
  serial0_send: (data: string) => void;
}

interface V86Like extends SerialLike {
  add_listener: (event: string, listener: (byte: number) => void) => void;
  remove_listener?: (event: string, listener: (byte: number) => void) => void;
  destroy?: () => Promise<void>;
}

interface V86Ctor {
  new (options: Record<string, unknown>): V86Like;
}

const MAX_OUTPUT = 262144;
const BASE_URL = (import.meta as unknown as { env: Record<string, string> }).env?.BASE_URL ?? "/";
const V86_SCRIPT_URL = `${BASE_URL}nexora-linux/libv86.js`;
const V86_WASM_URL = `${BASE_URL}nexora-linux/v86.wasm`;
const V86_FALLBACK_URL = `${BASE_URL}nexora-linux/v86-fallback.wasm`;
const BIOS_URL = `${BASE_URL}nexora-linux/bios/seabios.bin`;
const VGABIOS_URL = `${BASE_URL}nexora-linux/bios/vgabios.bin`;
const BZIMAGE_URL = `${BASE_URL}nexora-linux/buildroot-bzimage68.bin`;
const BOOT_TIMEOUT_MS = 180000;

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export class LinuxVm {
  private emulator: V86Like | null = null;
  private v86Ctor: V86Ctor | null = null;
  private listeners = new Set<(state: LinuxVmState) => void>();
  private output = "";
  private status: LinuxVmStatus = "idle";
  private booted = false;
  private bootError: string | null = null;
  private bootingPromise: Promise<void> | null = null;
  private outputMax = MAX_OUTPUT;
  private serialWriter: ((data: string) => void) | null = null;
  private vmFiles: Record<string, string> = {};
  private commandQueue: Promise<unknown> = Promise.resolve();
  private workspaceReady = false;

  getState(): LinuxVmState {
    return { status: this.status, booted: this.booted, bootError: this.bootError, output: this.output };
  }

  subscribe = (listener: (state: LinuxVmState) => void): (() => void) => {
    this.listeners.add(listener);
    listener(this.getState());
    return () => { this.listeners.delete(listener); };
  };

  private emit(): void {
    const state = this.getState();
    this.listeners.forEach(listener => listener(state));
  }

  private setStatus(status: LinuxVmStatus, bootError: string | null = this.bootError): void {
    this.status = status;
    this.bootError = bootError;
    this.emit();
  }

  boot(): Promise<void> {
    if (this.bootingPromise) return this.bootingPromise;
    if (this.emulator) {
      if (this.booted && this.status === "ready") return Promise.resolve();
    }
    this.bootingPromise = this.bootInternal().finally(() => { this.bootingPromise = null; });
    return this.bootingPromise;
  }

  private async bootInternal(): Promise<void> {
    this.setStatus("loading");
    try {
      const V86 = await this.loadV86();
      this.setStatus("booting");
      const emulator = new V86({
        wasm_path: V86_WASM_URL,
        bios: { url: BIOS_URL },
        vga_bios: { url: VGABIOS_URL },
        bzimage: { url: BZIMAGE_URL, async: false },
        filesystem: {},
        cmdline: "tsc=reliable mitigations=off random.trust_cpu=on",
        autostart: true,
        disable_keyboard: true,
        disable_speaker: true,
        memory_size: 64 * 1024 * 1024,
        vga_memory_size: 8 * 1024 * 1024
      });
      this.emulator = emulator;
      emulator.add_listener("serial0-output-byte", byte => this.handleSerialByte(byte));
      await this.waitForReady();
      this.booted = true;
      this.setStatus("ready");
    } catch (error) {
      this.bootError = error instanceof Error ? error.message : "Falha ao iniciar o Linux.";
      this.setStatus("error");
      try { await this.emulator?.destroy?.(); } catch { /* ignorar */ }
      this.emulator = null;
      this.booted = false;
      throw error;
    }
  }

  private async waitForReady(): Promise<void> {
    // Não depende do formato do prompt (que muda entre imagens): pergunta ao
    // shell e espera uma resposta única.
    const deadline = Date.now() + BOOT_TIMEOUT_MS;
    let ready = false;
    while (Date.now() < deadline) {
      const emulator = this.emulator as SerialLike | null;
      if (!emulator?.serial0_send) throw new Error("Emulador serial indisponível.");
      emulator.serial0_send("\necho N$((20+1))X\n");
      await sleep(2500);
      if (/N21X/.test(this.output.slice(-4000))) { ready = true; break; }
    }
    if (!ready) throw new Error("Boot do Linux expirou antes de exibir o prompt.");

    await this.setupWorkspace();
  }

  private async workspaceMounted(): Promise<boolean> {
    const out = await this.sendCommand("grep -q ' /workspace ' /proc/mounts && echo WS_YES || echo WS_NO");
    return out.includes("WS_YES");
  }

  /**
   * Deixa o 9p acessível em /workspace.
   *
   * Na imagem v86 o compartilhamento já vem montado em /mnt; montar de novo em
   * /workspace falha com "Device or resource busy". O caminho certo é um bind
   * mount. Se não houver 9p montado, tenta o mount virtio direto.
   */
  private async setupWorkspace(): Promise<void> {
    await this.sendCommand("mkdir -p /workspace");
    if (await this.workspaceMounted()) {
      this.workspaceReady = true;
      await this.sendCommand("cd /workspace");
      return;
    }

    await this.sendCommand("mount --bind /mnt /workspace");
    if (await this.workspaceMounted()) {
      this.workspaceReady = true;
      await this.sendCommand("cd /workspace");
      return;
    }

    await this.sendCommand("mount -t 9p -o trans=virtio,version=9p2000.L host9p /workspace");
    this.workspaceReady = await this.workspaceMounted();
    await this.sendCommand("cd /workspace");
  }

  private async sendCommand(command: string, timeoutMs = 30000): Promise<string> {
    const emulator = this.emulator as SerialLike | null;
    if (!emulator?.serial0_send) throw new Error("Emulador serial indisponível.");

    // Marcador único no fim do comando: sabe exatamente quando terminou,
    // independente do formato do prompt, e captura o exit code.
    const marker = `__NX${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const sent = `${command}; echo ${marker}_$?`;
    const pattern = markerPattern(marker);
    const startIndex = this.output.length;
    emulator.serial0_send(`${sent}\n`);

    const start = Date.now();
    return await new Promise<string>((resolve) => {
      const tick = () => {
        const text = this.output.slice(startIndex);
        const match = text.match(pattern);
        if (match) {
          const exit = Number(match[1]);
          let clean = stripCommandEcho(text.slice(0, match.index ?? 0), sent);
          clean = clean.replace(/^\r?\n/, "").replace(/\r/g, "").trimEnd();
          if (exit !== 0) clean += `${clean ? "\n" : ""}[exit ${exit}]`;
          resolve(clean);
        } else if (Date.now() - start > timeoutMs) {
          resolve(text.replace(/\r/g, ""));
        } else {
          setTimeout(tick, 60);
        }
      };
      tick();
    });
  }

  /** Envia texto bruto para o serial (entrada interativa do terminal). */
  write(data: string): void {
    const emulator = this.emulator as SerialLike | null;
    if (!emulator?.serial0_send || !data) return;
    emulator.serial0_send(data);
  }

  /** Executa um comando no shell do Linux (inicia a VM se necessário). */
  async runCommand(command: string, options: { timeoutMs?: number } = {}): Promise<string> {
    const run = async () => {
      await this.boot();
      const clean = command.trim();
      if (!clean) return "";
      const raw = await this.sendCommand(clean, options.timeoutMs ?? 30000);
      return stripAnsi(raw).trimEnd();
    };
    const next = this.commandQueue.then(run, run);
    this.commandQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  private handleSerialByte(byte: number): void {
    const ch = String.fromCharCode(byte);
    this.output += ch;
    if (this.output.length > this.outputMax) {
      this.output = this.output.slice(-this.outputMax);
    }
    this.serialWriter?.(ch);
  }

  setSerialWriter(writer: ((data: string) => void) | null): void {
    this.serialWriter = writer;
  }

  async stop(): Promise<void> {
    if (!this.emulator) {
      this.status = "idle";
      this.emit();
      return;
    }
    try { await this.emulator.destroy?.(); } catch { /* ignorar */ }
    this.emulator = null;
    this.booted = false;
    this.workspaceReady = false;
    this.status = "stopping";
    this.emit();
    await sleep(50);
    this.status = "idle";
    this.emit();
  }

  async ensureV86Script(): Promise<V86Ctor> {
    if (this.v86Ctor) return this.v86Ctor;
    await this.loadScript();
    const w = window as unknown as Record<string, unknown>;
    const Ctor = w.V86;
    if (typeof Ctor !== "function") throw new Error("v86 não expôs o construtor V86.");
    this.v86Ctor = Ctor as V86Ctor;
    return this.v86Ctor;
  }

  private async loadV86(): Promise<V86Ctor> {
    const V86 = await this.ensureV86Script();
    this.v86Ctor = V86;
    return V86;
  }

  private async loadScript(): Promise<void> {
    if (document.querySelector("script[data-nexora-v86]")) return;
    await new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>("script[data-nexora-v86]");
      if (existing) { existing.addEventListener("load", () => resolve()); existing.addEventListener("error", () => reject(new Error("Falha ao carregar v86."))); return; }
      const script = document.createElement("script");
      script.src = V86_SCRIPT_URL;
      script.dataset.nexoraV86 = "true";
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Falha ao carregar v86."));
      document.head.appendChild(script);
    });
  }

  async pushProjectToVm(files: Record<string, string>): Promise<void> {
    await this.boot();
    const emulator = this.emulator as (SerialLike & { create_file?: (file: string, data: Uint8Array) => Promise<unknown> }) | null;
    if (!emulator?.create_file) throw new Error("Filesystem 9p indisponível.");
    if (!this.workspaceReady) {
      throw new Error("O workspace do Linux não está montado; não é possível enviar arquivos.");
    }
    const paths = Object.keys(files);
    const mkdirs = new Set<string>();
    for (const path of paths) {
      const norm = normalizeWorkspacePath(path);
      const idx = norm.lastIndexOf("/");
      const dir = idx > 0 ? norm.slice(0, idx) : "";
      if (dir) mkdirs.add(dir);
    }
    const mkdirCmd = [...mkdirs].map(d => `/workspace/${d}`).join(" ");
    if (mkdirCmd) {
      await this.runCommand(`mkdir -p ${mkdirCmd}`);
    }
    for (const path of paths) {
      const norm = normalizeWorkspacePath(path);
      await emulator.create_file(`/${norm}`, new TextEncoder().encode(files[path] ?? ""));
    }
    this.vmFiles = Object.fromEntries(Object.entries(files).map(([p, c]) => [normalizeWorkspacePath(p), c]));
    this.persistVmWorkspace();
  }

  async readVmWorkspace(): Promise<Record<string, string>> {
    await this.boot();
    const emulator = this.emulator as (SerialLike & { read_file?: (file: string) => Promise<Uint8Array> }) | null;
    if (!emulator?.read_file) {
      throw new Error("Leitura do filesystem 9p indisponível.");
    }
    if (!this.workspaceReady) {
      throw new Error("O workspace do Linux não está montado; não é possível ler arquivos.");
    }
    const listing = await this.runCommand("find /workspace -type f");
    const files: Record<string, string> = {};
    const lines = listing.split("\n").map(l => l.trim()).filter(l => l.length > 0);
    for (const line of lines) {
      const guestPath = line.startsWith("/workspace/") ? line : `/workspace/${line}`;
      const fsPath = `/${guestPath.replace(/^\/workspace\//, "")}`;
      const data = await emulator.read_file(fsPath);
      if (!data) continue;
      const content = new TextDecoder().decode(data);
      const rel = guestPath.replace(/^\/workspace\//, "");
      if (content.includes("\u0000")) continue; // ignora binários
      if (!rel) continue;
      files[rel] = content;
    }
    return files;
  }

  async pullFromVm(): Promise<Record<string, string>> {
    const files = await this.readVmWorkspace();
    this.vmFiles = files;
    this.persistVmWorkspace();
    return files;
  }

  /** Lê um arquivo do /workspace (9p) pelo caminho relativo. */
  async readWorkspaceFile(path: string): Promise<string> {
    await this.boot();
    const emulator = this.emulator as (SerialLike & { read_file?: (file: string) => Promise<Uint8Array> }) | null;
    if (!emulator?.read_file) throw new Error("Leitura do filesystem 9p indisponível.");
    const norm = normalizeWorkspacePath(path);
    const data = await emulator.read_file(`/${norm}`);
    return new TextDecoder().decode(data);
  }

  /** Escreve um arquivo no /workspace (9p), criando diretórios se preciso. */
  async writeWorkspaceFile(path: string, content: string): Promise<void> {
    await this.boot();
    const emulator = this.emulator as (SerialLike & { create_file?: (file: string, data: Uint8Array) => Promise<unknown> }) | null;
    if (!emulator?.create_file) throw new Error("Escrita no filesystem 9p indisponível.");
    const norm = normalizeWorkspacePath(path);
    const dir = norm.includes("/") ? norm.slice(0, norm.lastIndexOf("/")) : "";
    if (dir) await this.runCommand(`mkdir -p /workspace/${dir}`);
    await emulator.create_file(`/${norm}`, new TextEncoder().encode(content));
  }

  persistVmWorkspace(): Record<string, string> | null {
    if (Object.keys(this.vmFiles).length === 0) return null;
    try {
      localStorage.setItem(LINUX_WORKSPACE_KEY, encodeWorkspace(this.vmFiles));
      return this.vmFiles;
    } catch {
      return null;
    }
  }

  loadVmWorkspace(): Record<string, string> | null {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(LINUX_WORKSPACE_KEY) : null;
    const files = decodeWorkspace(raw);
    if (!files) return null;
    this.vmFiles = files;
    return files;
  }
}

export const linuxVm = new LinuxVm();
