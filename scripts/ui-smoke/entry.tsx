import React from "react";
import ReactDOM from "react-dom/client";
import App from "../../src/App.tsx";
import { DialogProvider } from "../../src/app/dialogs.tsx";
import { ErrorBoundary } from "../../src/app/ErrorBoundary.tsx";

const el = document.getElementById("root");
if (el) {
  ReactDOM.createRoot(el).render(
    <ErrorBoundary label="NEXORA AI">
      <DialogProvider>
        <App />
      </DialogProvider>
    </ErrorBoundary>
  );
}
