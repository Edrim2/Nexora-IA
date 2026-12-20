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

/** Resposta binária mínima (mesmo formato do fetch para o que interessa). */
export interface BinaryResponse {
  ok: boolean;
  status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/**
 * `appFetchBinary`: baixa bytes (ex.: snapshot .tar.gz de um repositório).
 * No Android usa `CapacitorHttp` com `responseType: "arraybuffer"` (sem CORS);
 * na web usa `fetch`.
 */
export async function appFetchBinary(url: string): Promise<BinaryResponse> {
  if (isNative()) {
    const response = await CapacitorHttp.request({
      url,
      method: "GET",
      responseType: "arraybuffer",
      connectTimeout: 15000,
      readTimeout: 120000
    });
    const bytes = toBytes(response.data);
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    };
  }

  const response = await fetch(url);
  return { ok: response.ok, status: response.status, arrayBuffer: () => response.arrayBuffer() };
}

function toBytes(data: unknown): Uint8Array {
  if (typeof data === "string") return bytesFromBase64(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (Array.isArray(data)) return new Uint8Array(data);
  return new Uint8Array(0);
}

/** Decodifica base64 (o CapacitorHttp devolve arraybuffer como base64). */
export function bytesFromBase64(value: string): Uint8Array {
  if (typeof atob === "function") {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  const BufferCtor = (globalThis as { Buffer?: { from(data: string, encoding: string): Uint8Array } }).Buffer;
  if (BufferCtor) return new Uint8Array(BufferCtor.from(value, "base64"));
  throw new Error("Base64 indisponível neste ambiente.");
}

function safeJson(body: string): unknown {
  try { return JSON.parse(body); } catch { return body; }
}
