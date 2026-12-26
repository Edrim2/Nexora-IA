// Histórico local das imagens criadas/editadas pela NEXORA.
//
// Fica somente no dispositivo. Guarda URLs públicas (Pollinations) + prompt
// para permitir reabrir, editar de novo, salvar, compartilhar e reenviar ao
// chat sem precisar gerar tudo de novo. Nunca guarda segredos.

export const IMAGE_HISTORY_KEY = "nexora.image.history.v1";
export const MAX_IMAGE_HISTORY = 12;
export const MAX_HISTORY_PROMPT_CHARS = 500;

export interface ImageHistoryEntry {
  id: string;
  prompt: string;
  url: string;
  aspectId: string;
  model: string;
  sourceUrl?: string;
  createdAt: number;
}

export interface ImageHistoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function imageHistoryStorage(): ImageHistoryStorage {
  const ls = (globalThis as { localStorage?: ImageHistoryStorage }).localStorage;
  if (ls) return ls;
  const map = new Map<string, string>();
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: key => { map.delete(key); }
  };
}

function cleanPrompt(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_HISTORY_PROMPT_CHARS);
}

function isSafeImageUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  return /^https?:\/\//i.test(value) || /^data:image\/(png|jpeg|webp|gif);base64,/i.test(value);
}

function sanitizeEntry(value: unknown, now: number): ImageHistoryEntry | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<ImageHistoryEntry>;
  const url = typeof raw.url === "string" ? raw.url.trim() : "";
  const prompt = cleanPrompt(raw.prompt);
  if (!isSafeImageUrl(url) || !prompt) return null;
  const source = typeof raw.sourceUrl === "string" && isSafeImageUrl(raw.sourceUrl) ? raw.sourceUrl : undefined;
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 80) : `img-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    prompt,
    url,
    aspectId: typeof raw.aspectId === "string" && raw.aspectId ? raw.aspectId.slice(0, 40) : "square",
    model: typeof raw.model === "string" && raw.model ? raw.model.slice(0, 40) : "flux",
    ...(source ? { sourceUrl: source } : {}),
    createdAt: typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : now
  };
}

export function loadImageHistory(store: ImageHistoryStorage = imageHistoryStorage()): ImageHistoryEntry[] {
  try {
    const raw = store.getItem(IMAGE_HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed
      .map(item => sanitizeEntry(item, now))
      .filter((item): item is ImageHistoryEntry => item !== null)
      .slice(-MAX_IMAGE_HISTORY);
  } catch {
    return [];
  }
}

export function saveImageHistory(list: readonly ImageHistoryEntry[], store: ImageHistoryStorage = imageHistoryStorage()): void {
  const now = Date.now();
  const clean = list
    .map(item => sanitizeEntry(item, now))
    .filter((item): item is ImageHistoryEntry => item !== null)
    .slice(-MAX_IMAGE_HISTORY);
  try {
    if (clean.length === 0) store.removeItem(IMAGE_HISTORY_KEY);
    else store.setItem(IMAGE_HISTORY_KEY, JSON.stringify(clean));
  } catch {
    // armazenamento cheio: histórico é conveniência, não quebra a tela
  }
}

/** Adiciona (ou move para o topo se a URL já existir) e devolve a lista nova. */
export function addImageHistory(
  entry: Omit<ImageHistoryEntry, "id" | "createdAt"> & Partial<Pick<ImageHistoryEntry, "id" | "createdAt">>,
  store: ImageHistoryStorage = imageHistoryStorage()
): ImageHistoryEntry[] {
  const now = Date.now();
  const clean = sanitizeEntry({ ...entry, id: entry.id ?? `img-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`, createdAt: entry.createdAt ?? now }, now);
  if (!clean) return loadImageHistory(store);
  const previous = loadImageHistory(store);
  const existing = previous.find(item => item.url === clean.url);
  const merged: ImageHistoryEntry = existing
    ? {
        ...existing,
        prompt: clean.prompt,
        aspectId: clean.aspectId,
        model: clean.model,
        ...(clean.sourceUrl ? { sourceUrl: clean.sourceUrl } : {}),
        createdAt: clean.createdAt
      }
    : clean;
  const rest = previous.filter(item => item.id !== existing?.id && item.url !== clean.url);
  const next = [...rest, merged].slice(-MAX_IMAGE_HISTORY);
  saveImageHistory(next, store);
  return next;
}

export function removeImageHistory(id: string, store: ImageHistoryStorage = imageHistoryStorage()): ImageHistoryEntry[] {
  const next = loadImageHistory(store).filter(item => item.id !== id);
  saveImageHistory(next, store);
  return next;
}

export function clearImageHistory(store: ImageHistoryStorage = imageHistoryStorage()): void {
  try { store.removeItem(IMAGE_HISTORY_KEY); } catch { /* ignorado */ }
}

/** Nome de arquivo seguro (sem caminho/segmentos) com extensão coerente. */
export function imageFileName(prompt: string, mimeType = "image/jpeg"): string {
  const slug = cleanPrompt(prompt)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "imagem";
  const ext = mimeType === "image/png" ? "png"
    : mimeType === "image/webp" ? "webp"
    : mimeType === "image/gif" ? "gif"
    : "jpg";
  return `nexora-${slug}.${ext}`;
}

export function dataUrlMime(dataUrl: string): string {
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,/i.exec(dataUrl);
  return match ? match[1].toLowerCase() : "image/jpeg";
}

/** Conteúdo binário de uma data URL base64 (lança se inválida). */
export function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mime: string } {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match || !match[2]) throw new Error("Imagem inválida (data URL esperada).");
  const binary = atob(match[3]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return { bytes, mime: (match[1] || "image/jpeg").toLowerCase() };
}

/** Converte URL pública em data URL (via fetch) para permitir salvar/compartilhar. */
export async function imageUrlToDataUrl(url: string, fetcher: typeof fetch = fetch): Promise<string> {
  if (/^data:image\//i.test(url)) return url;
  const response = await fetcher(url);
  if (!response.ok) throw new Error(`Falha ao baixar a imagem (HTTP ${response.status}).`);
  const blob = await response.blob();
  if (!blob.type.startsWith("image/")) throw new Error("O servidor não devolveu uma imagem.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${blob.type.split(";")[0]};base64,${btoa(binary)}`;
}
