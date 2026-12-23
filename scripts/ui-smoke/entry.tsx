import React from "react";
import ReactDOM from "react-dom/client";
import App from "../../src/App.tsx";

const el = document.getElementById("root");
if (el) {
  ReactDOM.createRoot(el).render(<App />);
}
