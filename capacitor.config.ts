import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "br.com.edrim2.nexoraai",
  appName: "NEXORA AI",
  webDir: "dist",
  bundledWebRuntime: false,
  server: {
    // Permite http://127.0.0.1 no WebView (ex.: servidor de desenvolvimento local).
    allowMixedContent: true,
    androidScheme: "https"
  }
};

export default config;