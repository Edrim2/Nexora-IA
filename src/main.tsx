import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
// Fontes embutidas (woff2 no bundle): o app abre com a tipografia certa
// sem precisar acessar fonts.googleapis.com na primeira pintura.
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/dm-sans/700.css";
import "@fontsource/space-grotesk/500.css";
import "@fontsource/space-grotesk/600.css";
import "@fontsource/space-grotesk/700.css";
import "./style.css";
import { DialogProvider } from "./app/dialogs.tsx";
import { ErrorBoundary } from "./app/ErrorBoundary.tsx";
import { installGlobalErrorHandlers } from "./app/globalErrors.ts";
import { appendAudit } from "./runtime/auditLog.ts";

// Proteção global: promise rejeitada / erro global não derruba o app.
installGlobalErrorHandlers((kind, message) => {
  // Crash/rejeição fica registrado localmente (visível na auditoria do Terminal).
  appendAudit({ kind: "error", detail: `${kind}: ${message}` });
});

const rootEl = document.getElementById("root");

if (!rootEl) {
  // Nunca renderiza em branco silencioso.
  document.body.innerHTML =
    '<div style="font-family:system-ui;padding:24px;color:#f1eef8;background:#0b0912">NEXORA AI: elemento #root não encontrado.</div>';
} else {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <ErrorBoundary label="NEXORA AI">
        <DialogProvider>
          <App />
        </DialogProvider>
      </ErrorBoundary>
    </React.StrictMode>
  );
}
