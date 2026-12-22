import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

import { getAiCore, getModelForProvider, loadAiSettings } from "../ai/aiSettings.ts";
import { GitHubConnector } from "../devintelligence/GitHubConnector.ts";
import { appFetch } from "../app/capacitorFetch.ts";
import { linuxVm } from "../studio/linuxVm.ts";

type Status = "ok" | "warn" | "off" | "error" | "checking";

interface Row {
  id: string;
  label: string;
  status: Status;
  detail: string;
  action?: { label: string; run: () => void };
}

/** Painel "Conexões": testa o que dá para testar e mostra o que falta configurar. */
export default function HealthTool({ onOpenAi }: { onOpenAi: () => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);

  function patch(id: string, partial: Partial<Row>) {
    setRows(previous => previous.map(row => row.id === id ? { ...row, ...partial } : row));
  }

  async function runChecks() {
    if (busy) return;
    setBusy(true);
    const settings = loadAiSettings();

    setRows([
      { id: "ai", label: "Provedor de IA", status: "checking", detail: "verificando..." },
      { id: "github", label: "GitHub", status: "checking", detail: "verificando..." },
      { id: "opencode", label: "OpenCode (agente)", status: "checking", detail: "verificando..." },
      { id: "devcore", label: "Dev Core", status: "checking", detail: "verificando..." },
      { id: "terminal", label: "Terminal Linux", status: "checking", detail: "verificando..." },
      { id: "storage", label: "Armazenamento", status: "checking", detail: "verificando..." }
    ]);

    // IA
    try {
      const engines = await getAiCore().listEngines();
      const available = engines.filter(engine => engine.available);
      patch("ai", available.length > 0
        ? {
            status: "ok",
            detail: `${available.map(engine => engine.label).join(", ")} · modelo ${getModelForProvider(settings)}`,
            action: { label: "Trocar", run: onOpenAi }
          }
        : { status: "warn", detail: "Nenhum provedor configurado.", action: { label: "Configurar", run: onOpenAi } });
    } catch (error) {
      patch("ai", { status: "error", detail: error instanceof Error ? error.message : "erro" });
    }

    // GitHub
    if (!settings.githubToken) {
      patch("github", {
        status: "warn",
        detail: "Token não configurado (importar repositório público ainda funciona).",
        action: { label: "Configurar", run: onOpenAi }
      });
    } else {
      try {
        const user = await new GitHubConnector({ tokenProvider: () => settings.githubToken })
          .getAuthenticatedUser();
        patch("github", {
          status: "ok",
          detail: `Conectado como ${user.login}.`,
          action: { label: "Trocar", run: onOpenAi }
        });
      } catch (error) {
        patch("github", {
          status: "error",
          detail: error instanceof Error ? error.message : "Token inválido.",
          action: { label: "Corrigir", run: onOpenAi }
        });
      }
    }

    // OpenCode (agente)
    try {
      const base = settings.opencodeBaseUrl.trim().replace(/\/+$/, "");
      const headers: Record<string, string> = { Accept: "application/json" };
      if (settings.opencodeToken) {
        headers.Authorization = settings.opencodeUsername
          ? `Basic ${btoa(`${settings.opencodeUsername}:${settings.opencodeToken}`)}`
          : `Bearer ${settings.opencodeToken}`;
      }
      const response = await appFetch(`${base}/api/info`, { headers });
      if (response.ok) {
        const info = await response.json() as { version?: string } | null;
        patch("opencode", {
          status: "ok",
          detail: `Servidor online${info?.version ? ` · v${info.version}` : ""} · ${base}`,
          action: { label: "Configurar", run: onOpenAi }
        });
      } else {
        patch("opencode", {
          status: "warn",
          detail: `Servidor respondeu HTTP ${response.status} (confira usuário/senha).`,
          action: { label: "Configurar", run: onOpenAi }
        });
      }
    } catch {
      patch("opencode", {
        status: "warn",
        detail: "Servidor não alcançado. Ele está rodando?",
        action: { label: "Configurar", run: onOpenAi }
      });
    }

    // Dev Core
    const devCoreUrl = (() => {
      try { return localStorage.getItem("nexora.devcore.url") ?? ""; } catch { return ""; }
    })().trim();
    if (!devCoreUrl) {
      patch("devcore", { status: "off", detail: "Não configurado (a VM embutida é usada)." });
    } else {
      try {
        const response = await appFetch(`${devCoreUrl.replace(/\/+$/, "")}/health`);
        patch("devcore", response.ok
          ? { status: "ok", detail: `Online · ${devCoreUrl}` }
          : { status: "warn", detail: `Respondeu HTTP ${response.status}.` });
      } catch {
        patch("devcore", { status: "error", detail: "Sem resposta do servidor." });
      }
    }

    // Terminal Linux
    const state = linuxVm.getState();
    patch("terminal", {
      status: state.status === "error" ? "error" : state.booted ? "ok" : "off",
      detail: `${state.status}${state.bootError ? ` · ${state.bootError}` : ""}${state.booted ? "" : " · inicia no primeiro uso"}`
    });

    // Armazenamento
    try {
      let bytes = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i) ?? "";
        bytes += key.length + (localStorage.getItem(key)?.length ?? 0);
      }
      const mb = bytes / 1024 / 1024;
      patch("storage", {
        status: mb > 4 ? "warn" : "ok",
        detail: `${mb.toFixed(2)} MB usados${mb > 4 ? " · considere apagar conversas antigas" : ""}`
      });
    } catch {
      patch("storage", { status: "warn", detail: "Não foi possível medir o uso." });
    }

    setBusy(false);
  }

  useEffect(() => { void runChecks(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  return (
    <div className="panel">
      <div className="panel-head">
        <b>Conexões e saúde do app</b>
        <button className="small" onClick={() => void runChecks()} disabled={busy}>
          <RefreshCw size={12} /> {busy ? "Testando..." : "Testar de novo"}
        </button>
      </div>

      <div className="health-list">
        {rows.map(row => (
          <div key={row.id} className="health-row">
            <span className={`dot ${row.status === "ok" ? "" : row.status === "off" || row.status === "checking" ? "idle" : "warn"}`} />
            <div className="health-body">
              <b>{row.label}</b>
              <span>{row.detail}</span>
            </div>
            {row.action && <button className="small" onClick={row.action.run}>{row.action.label}</button>}
          </div>
        ))}
      </div>

      <p className="muted small">
        Testa de verdade o que dá para testar (token do GitHub, servidor OpenCode, Dev Core) e mostra
        o estado do terminal e do armazenamento. O que não dá para checar aparece como não configurado.
      </p>
    </div>
  );
}
