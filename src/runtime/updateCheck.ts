/**
 * Verificação de atualização do APK.
 *
 * Compara a versão do app com a última release publicada no GitHub e avisa na
 * interface. Puro (o download é injetado) e testável.
 */
export const APP_VERSION = "1.0.2";
export const RELEASES_LATEST_URL = "https://api.github.com/repos/Edrim2/Nexora-IA/releases/latest";

export interface ReleaseInfo {
  tag: string;
  url: string;
}

export interface ReleaseFetcher {
  (url: string): Promise<{ ok: boolean; json(): Promise<unknown> }>;
}

/** "V1.0.2" -> [1, 0, 2]. Aceita sufixos como "-beta". */
export function parseVersion(value: string): number[] | null {
  const clean = (value ?? "").trim().replace(/^v/i, "").split(/[-+ ]/)[0];
  if (!clean) return null;
  const parts = clean.split(".").map(part => Number(part));
  if (parts.length === 0 || parts.some(part => !Number.isFinite(part) || part < 0)) return null;
  return parts;
}

export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  const size = Math.max(a.length, b.length);
  for (let i = 0; i < size; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

export async function checkLatestRelease(fetcher: ReleaseFetcher): Promise<ReleaseInfo | null> {
  try {
    const response = await fetcher(RELEASES_LATEST_URL);
    if (!response.ok) return null;
    const payload = await response.json() as { tag_name?: unknown; html_url?: unknown };
    const tag = typeof payload?.tag_name === "string" ? payload.tag_name.trim() : "";
    if (!tag) return null;
    return {
      tag,
      url: typeof payload?.html_url === "string" ? payload.html_url : ""
    };
  } catch {
    return null;
  }
}
