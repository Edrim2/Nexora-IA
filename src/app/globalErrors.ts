/**
 * Instalação global de proteção contra crash.
 * - `unhandledrejection` (Promise rejeitada sem catch) → não derruba, não vaza segredo.
 * - `error` (erro global) → não derruba.
 * - `rejectionhandled` não é usado.
 * Nenhum `alert()` nativo. Nada é logado com segredo.
 */
import { redactSecrets } from "../devintelligence/secrets.ts";

export interface GlobalErrorSink {
  (kind: "unhandledrejection" | "error", message: string): void;
}

let installed = false;

export function installGlobalErrorHandlers(onError?: GlobalErrorSink): () => void {
  if (typeof window === "undefined" || installed) return () => { /* noop */ };
  installed = true;

  const safe = (kind: "unhandledrejection" | "error", raw: unknown) => {
    let message = "erro desconhecido";
    if (raw instanceof Error) message = raw.message;
    else if (typeof raw === "string") message = raw;
    else if (raw && typeof raw === "object" && "reason" in raw) {
      const reason = (raw as { reason?: unknown }).reason;
      message = reason instanceof Error ? reason.message : String(reason ?? "rejeição não tratada");
    } else message = String(raw ?? "erro");

    message = redactSecrets(message).slice(0, 500);
    try { onError?.(kind, message); } catch { /* noop */ }
    try { console.error(`[nexora] ${kind}:`, message); } catch { /* noop */ }
    // NÃO re-throw: app não cai.
  };

  const onRejection = (event: PromiseRejectionEvent) => {
    // Evita "Uncaught (in promise)" e mantém app vivo.
    event.preventDefault();
    safe("unhandledrejection", event.reason);
  };
  const onErrorEvent = (event: Event) => {
    const e = event as ErrorEvent;
    safe("error", e.error ?? e.message ?? "erro");
  };

  window.addEventListener("unhandledrejection", onRejection);
  window.addEventListener("error", onErrorEvent);

  return () => {
    window.removeEventListener("unhandledrejection", onRejection);
    window.removeEventListener("error", onErrorEvent);
    installed = false;
  };
}
