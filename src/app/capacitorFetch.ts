import { Capacitor, CapacitorHttp } from "@capacitor/core";
import type { BridgeFetch } from "../devintelligence/TestRunner.ts";

/**
 * `appFetch`: no Android nativo usa `CapacitorHttp` (nativo),
 * evitando bloqueio de mixed-content e CORS no WebView.
 * Em web/Node usa `fetch`.
 */
export const appFetch: BridgeFetch = async (url, init) => {
  if (isNative()) {
    const response = await CapacitorHttp.request({
      url,
      method: init?.method ?? "GET",
      headers: init?.headers ?? {},
      data: init?.body ? safeJson(init.body) : undefined,
      connectTimeout: 5000,
      readTimeout: 120000
    });
    const text = typeof response.data === "string" ? response.data : JSON.stringify(response.data ?? null);
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      text,
      json: async () => response.data ?? null
    };
  }

  const response = await fetch(url, {
    method: init?.method,
    headers: init?.headers,
    body: init?.body
  });
  const text = await response.text();
  return {
    ok: response.ok,
    status: response.status,
    text,
    json: async () => { try { return JSON.parse(text); } catch { return null; } }
  };
};

function isNative(): boolean {
  try { return Capacitor.isNativePlatform(); } catch { return false; }
}

function safeJson(body: string): unknown {
  try { return JSON.parse(body); } catch { return body; }
}
