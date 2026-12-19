/**
 * Registro de auditoria local: o que a NEXORA fez, quando e onde.
 *
 * Útil para autonomia: o usuário consegue revisar missões, comandos, importações
 * e envios ao GitHub depois que aconteceram. Sem segredos (o chamador já passa
 * o texto redigido).
 */
export interface AuditEntry {
  at: number;
  kind: AuditKind;
  detail: string;
}

export type AuditKind =
  | "mission"
  | "command"
  | "github-import"
  | "github-push"
  | "pull-request"
  | "settings"
  | "error";

export interface AuditStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const AUDIT_KEY = "nexora.audit.v1";
export const MAX_AUDIT_ENTRIES = 200;
const MAX_DETAIL = 400;

function defaultStorage(): AuditStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadAudit(storage: AuditStorage | null = defaultStorage()): AuditEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(AUDIT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is AuditEntry =>
        !!entry && typeof entry === "object" &&
        typeof (entry as AuditEntry).detail === "string" &&
        typeof (entry as AuditEntry).at === "number")
      .slice(0, MAX_AUDIT_ENTRIES);
  } catch {
    return [];
  }
}

export function appendAudit(
  entry: { kind: AuditKind; detail: string; at?: number },
  storage: AuditStorage | null = defaultStorage()
): AuditEntry[] {
  const next = [{
    at: entry.at ?? Date.now(),
    kind: entry.kind,
    detail: entry.detail.trim().slice(0, MAX_DETAIL)
  }, ...loadAudit(storage)].slice(0, MAX_AUDIT_ENTRIES);

  if (storage) {
    try {
      storage.setItem(AUDIT_KEY, JSON.stringify(next));
    } catch {
      // sem espaço: mantém só as entradas mais recentes
      try { storage.setItem(AUDIT_KEY, JSON.stringify(next.slice(0, 40))); } catch { /* desiste */ }
    }
  }
  return next;
}

export function clearAudit(storage: AuditStorage | null = defaultStorage()): void {
  try { storage?.removeItem(AUDIT_KEY); } catch { /* noop */ }
}

export function formatAuditTime(at: number): string {
  try {
    return new Date(at).toLocaleString([], {
      day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"
    });
  } catch {
    return String(at);
  }
}
