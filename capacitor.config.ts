import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "br.com.edrim2.nexoraai",
  appName: "NEXORA AI",
  webDir: "dist",
  bundledWebRuntime: false,
  server: {
    // llama.cpp (9931) usa plugin nativo; nexora-dev-core (9932) em 127.0.0.1 local.
    // Permite http://127.0.0.1 no WebView. Nenhum servidor externo é usado.
    allowMixedContent: true,
    androidScheme: "https"
  }
};

export default config;