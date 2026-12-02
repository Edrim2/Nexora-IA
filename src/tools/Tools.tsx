import { useEffect, useState } from "react";
import { ClipboardCopy, Cpu, Download, RefreshCw, Search, Trash2 } from "lucide-react";

import { HybridEngine } from "../ai/HybridEngine.ts";
import { LocalEngine } from "../ai/LocalEngine.ts";
import type { LocalAIStatus } from "../ai/localAiContract.ts";
import { diffStat, unifiedDiff } from "../devintelligence/diff.ts";
import { scanTextForSecrets } from "../devintelligence/secrets.ts";
import { nexoraRuntime } from "../runtime/Runtime.ts";
import { useDialog } from "../app/dialogs.tsx";
import type { DeviceInfo, AppStorageInfo } from "../services/DeviceService.ts";
import type { CompatibilityResult } from "../compatibility/CompatibilityTypes.ts";
import { backupLocalStorage, clearLocalStorage, listLocalStorage, prettyJson, type StorageItem } from "./localTools.ts";

type ToolTab = "engine" | "device" | "diff" | "json" | "secrets" | "storage";

const TOOLS: { id: ToolTab; label: string }[] = [
  { id: "engine", label: "Motor local" },
  { id: "device", label: "Diagnóstico" },
  { id: "diff", label: "Diff" },
  { id: "json", label: "JSON" },
  { id: "secrets", label: "Segredos" },
  { id: "storage", label: "Armazenamento" }
];

export default function Tools() {
  const [tab, setTab] = useState<ToolTab>("engine");

  return (
    <div className="tools">
      <div className="studio-tabs">
        {TOOLS.map(t => <button key={t.id} className={`studio-tab ${tab === t.id ? "active" : ""}`} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      {tab === "engine" && <EngineTool />}
      {tab === "device" && <DeviceTool />}
      {tab === "diff" && <DiffTool />}
      {tab === "json" && <JsonTool />}
      {tab === "secrets" && <SecretsTool />}
      {tab === "storage" && <StorageTool />}
    </div>
  );
}

// ------------------------------------------------------------ motor local

function EngineTool() {
  const [status, setStatus] = useState<LocalAIStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const engine = useState(() => new LocalEngine())[0];

  async function refresh() {
    setLoading(true);
    try { setStatus(await engine.getStatus()); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, []);

  return (
    <div className="panel">
      <div className="panel-head"><b>Motor de IA local</b><button className="small" onClick={refresh}><RefreshCw size={13} /></button></div>
      {status ? (
        <div className="diag">
          <div className="stat-grid">
            <Stat label="Disponível" value={status.available ? "sim" : "não"} />
            <Stat label="Engine" value={status.engine} />
            <Stat label="Modelo" value={status.model ?? "não identificado"} />
            <Stat label="Servidor" value={status.server} />
            <Stat label="Contrato" value={status.contractVersion} />
          </div>
          <p className="muted small">{status.message}</p>
        </div>
      ) : <p className="muted small">{loading ? "Verificando..." : "Sem informação."}</p>}
      <p className="muted small">
        Requer <code>llama.cpp</code> rodando em <code>http://127.0.0.1:9931</code> com um modelo GGUF local.
        Sem servidor, nenhuma resposta é simulada. Nenhum modelo estatístico experimental é apresentado como LLM.
        Contrato LocalAI v1.0.0: <code>native/android/LocalAIContract.md</code>.
      </p>
    </div>
  );
}

// ------------------------------------------------------------ diagnóstico

function DeviceTool() {
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [storage, setStorage] = useState<AppStorageInfo | null>(null);
  const [compat, setCompat] = useState<CompatibilityResult | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  async function run() {
    setError("");
    try {
      const status = await nexoraRuntime.initialize();
      setReady(status.state === "ready");
      setDevice(nexoraRuntime.device.getInfo());
      setStorage(await nexoraRuntime.getAppStorageInfo());
      setCompat(await nexoraRuntime.evaluateCompatibility({
        id: "nexora-base", name: "NEXORA Base",
        platforms: ["android", "ios", "web"], minLogicalCores: 2
      }));
    } catch (e) { setError(e instanceof Error ? e.message : "Falha no diagnóstico."); }
  }
  useEffect(() => { void run(); }, []);

  const gb = (v: number | null | undefined) => v === null || v === undefined ? "não identificado" : `${v.toFixed(2)} GB`;

  return (
    <div className="panel">
      <div className="panel-head"><b>Diagnóstico do dispositivo</b><button className="small" onClick={run}><RefreshCw size={13} /></button></div>
      {error && <div className="chat-error"><b>Erro</b><span>{error}</span></div>}
      <div className="stat-grid">
        <Stat label="Runtime" value={ready ? "inicializado" : "aguardando"} />
        <Stat label="Plataforma" value={device?.platform ?? "—"} />
        <Stat label="Nativo" value={device ? (device.native ? "sim" : "não") : "—"} />
        <Stat label="Online" value={device ? (device.online ? "sim" : "não") : "—"} />
        <Stat label="Núcleos" value={String(device?.logicalCores ?? "—")} />
        <Stat label="RAM estimada" value={gb(device?.memoryEstimateGB)} />
        <Stat label="Storage app" value={gb(storage?.usageGB)} />
        <Stat label="Cota app" value={gb(storage?.quotaGB)} />
        <Stat label="Idioma" value={device?.language ?? "—"} />
        <Stat label="NCS" value={compat?.level ?? "não testada"} />
      </div>
      {compat && <>
        {compat.passed.map((p, i) => <div key={`p${i}`} className="ok-note small">✓ {p}</div>)}
        {compat.unknown.map((u, i) => <div key={`u${i}`} className="muted small">? {u}</div>)}
        {compat.failed.map((f, i) => <div key={`f${i}`} className="warn-note small">✕ {f}</div>)}
      </>}
      <p className="muted small">Informações indisponíveis aparecem como "não identificado". Nada é inventado.</p>
    </div>
  );
}

// ------------------------------------------------------------------- diff

function DiffTool() {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const diff = unifiedDiff(a, b, { fromFile: "a/original", toFile: "b/novo" });
  const stat = diffStat(a, b);
  return (
    <div className="panel">
      <div className="panel-head"><b>Prévia de diff</b><span className="muted small">+{stat.added} −{stat.removed}</span></div>
      <div className="studio-grid">
        <label className="field">Original<textarea className="input" rows={8} value={a} onChange={e => setA(e.target.value)} /></label>
        <label className="field">Novo<textarea className="input" rows={8} value={b} onChange={e => setB(e.target.value)} /></label>
      </div>
      <pre className="diff-view">{diff || "Sem diferenças."}</pre>
    </div>
  );
}

// ------------------------------------------------------------------- json

function JsonTool() {
  const [input, setInput] = useState("");
  const pretty = input.trim() ? prettyJson(input) : "";
  let error = "";
  if (input.trim()) { try { JSON.parse(input); } catch (e) { error = e instanceof Error ? e.message : "JSON inválido"; } }
  return (
    <div className="panel">
      <div className="panel-head"><b>JSON formatter / validator</b>
        <button className="small" onClick={() => navigator.clipboard?.writeText(pretty)}><ClipboardCopy size={13} /></button></div>
      <textarea className="input" rows={7} value={input} onChange={e => setInput(e.target.value)} placeholder='{"a":1}' />
      {error ? <div className="chat-error"><b>JSON inválido</b><span>{error}</span></div> : null}
      <pre className="diff-view">{pretty}</pre>
    </div>
  );
}

// --------------------------------------------------------------- segredos

function SecretsTool() {
  const [input, setInput] = useState("");
  const findings = scanTextForSecrets(input, "(entrada)");
  return (
    <div className="panel">
      <div className="panel-head"><b>Scanner de segredos</b><span className="muted small">{findings.length} ocorrência(s)</span></div>
      <textarea className="input" rows={7} value={input} onChange={e => setInput(e.target.value)}
        placeholder="Cole código ou configuração para verificar. Nada sai deste dispositivo." />
      <p className="muted small">Detecta tokens GitHub/OpenAI/AWS/Google/Slack, chaves privadas, JWT e atribuições suspeitas. O segredo nunca é exibido.</p>
      {findings.map((f, i) => <div key={i} className="warn-note small">{f.kind} · linha {f.line} · {f.excerpt}</div>)}
      {findings.length === 0 && input.trim() && <p className="ok-note small">Nenhum segredo detectado.</p>}
    </div>
  );
}

// ---------------------------------------------------------- armazenamento

function StorageTool() {
  const dialog = useDialog();
  const [items, setItems] = useState<StorageItem[]>([]);
  const refresh = () => setItems(listLocalStorage());
  useEffect(refresh, []);

  function exportBackup() {
    const url = URL.createObjectURL(new Blob([backupLocalStorage()], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = "nexora-backup.json"; a.click(); URL.revokeObjectURL(url);
  }

  return (
    <div className="panel">
      <div className="panel-head"><b>Armazenamento local</b>
        <div className="row"><button className="small" onClick={refresh}><RefreshCw size={12} /></button>
          <button className="small" onClick={exportBackup}><Download size={12} /> backup</button></div></div>
      <div className="search-box"><Search size={13} /><input readOnly value={`${items.length} chave(s)`} /></div>
      <div className="file-list">
        {items.map(item => <div key={item.key} className="file-row"><span className="file-name">{item.key}</span><small className="muted">{item.bytes} B</small></div>)}
        {items.length === 0 && <p className="muted small">Vazio.</p>}
      </div>
      <p className="muted small">Projetos, pesquisa e preferências ficam no dispositivo. Nenhum token GitHub é salvo aqui.</p>
      <button className="danger small" onClick={async () => { if (await dialog.confirm("Apagar todos os dados locais?", { danger: true })) { clearLocalStorage(); refresh(); } }}>
        <Trash2 size={12} /> Limpar armazenamento local</button>
    </div>
  );
}

function Stat(props: { label: string; value: string }) {
  return <div className="stat"><span>{props.label}</span><b>{props.value}</b></div>;
}

void Cpu;
