/**
 * Sessão de workspace do chat.
 *
 * O chat é a interface principal, então ele precisa lembrar qual repositório
 * foi importado (e o snapshot base) entre mensagens - para verificar, enviar
 * ao GitHub e comparar diffs sem abrir o Terminal.
 */
export interface WorkspaceSession {
  owner: string;
  repo: string;
  branch: string;
  baseFiles: Record<string, string>;
  at: number;
}

export interface SessionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const WORKSPACE_SESSION_KEY = "nexora.workspace.session.v1";
const MAX_BASE_BYTES = 300_000;

function defaultStorage(): SessionStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadWorkspaceSession(storage?: SessionStorage | null): WorkspaceSession | null {
  const store = storage === undefined ? defaultStorage() : storage;
  if (!store) return null;
  try {
    const raw = store.getItem(WORKSPACE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorkspaceSession>;
    if (typeof parsed.owner !== "string" || typeof parsed.repo !== "string") return null;
    return {
      owner: parsed.owner,
      repo: parsed.repo,
      branch: typeof parsed.branch === "string" && parsed.branch ? parsed.branch : "main",
      baseFiles: parsed.baseFiles && typeof parsed.baseFiles === "object" ? parsed.baseFiles : {},
      at: Number(parsed.at) || 0
    };
  } catch {
    return null;
  }
}

export function saveWorkspaceSession(
  session: Omit<WorkspaceSession, "at"> & { at?: number },
  storage?: SessionStorage | null
): WorkspaceSession {
  const value: WorkspaceSession = { ...session, at: session.at ?? Date.now() };
  const store = storage === undefined ? defaultStorage() : storage;
  if (!store) return value;

  try {
    let baseFiles = value.baseFiles;
    if (JSON.stringify(baseFiles).length > MAX_BASE_BYTES) baseFiles = {};
    store.setItem(WORKSPACE_SESSION_KEY, JSON.stringify({ ...value, baseFiles }));
  } catch {
    try {
      store.setItem(WORKSPACE_SESSION_KEY, JSON.stringify({ ...value, baseFiles: {} }));
    } catch { /* sem espaço */ }
  }
  return value;
}

export function clearWorkspaceSession(storage?: SessionStorage | null): void {
  const store = storage === undefined ? defaultStorage() : storage;
  try { store?.removeItem(WORKSPACE_SESSION_KEY); } catch { /* noop */ }
}
