export interface UpdateInfo {
  version: string;
  notes?: string;
  url?: string;
}

const CURRENT_VERSION = "1.0.0";
const MANIFEST_URL = "https://raw.githubusercontent.com/edrim2/nexora-ai/main/version.json";

export class UpdateService {
  async check(): Promise<UpdateInfo | null> {
    try {
      const res = await fetch(MANIFEST_URL, { cache: "no-store" });
      if (!res.ok) return null;
      const data = await res.json() as UpdateInfo;
      if (data.version && data.version !== CURRENT_VERSION) {
        return data;
      }
      return null;
    } catch {
      return null;
    }
  }

  notify(info: UpdateInfo): void {
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification("NEXORA — Nova versão disponível", {
        body: info.notes || `Versão ${info.version} disponível.`,
        icon: "/favicon.ico"
      });
    }
  }

  async requestPermission(): Promise<void> {
    if ("Notification" in window && Notification.permission === "default") {
      await Notification.requestPermission();
    }
  }
}
