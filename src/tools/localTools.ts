/** Ferramentas reais. Nada decorativo. */

export interface JsonCheck { ok: boolean; value?: unknown; error?: string; }

export function formatJson(input: string, indent = 2): JsonCheck {
  try { return { ok: true, value: JSON.parse(input) }; }
  catch (error) { return { ok: false, error: error instanceof Error ? error.message : "JSON inválido" }; }
}

export function prettyJson(input: string, indent = 2): string {
  const check = formatJson(input);
  return check.ok ? JSON.stringify(check.value, null, indent) : input;
}

// ------------------------------------------------------------- storage

export interface StorageItem { key: string; bytes: number; preview: string; }

export function listLocalStorage(): StorageItem[] {
  const items: StorageItem[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      const value = localStorage.getItem(key) ?? "";
      items.push({ key, bytes: value.length, preview: value.slice(0, 120) });
    }
  } catch { /* sem acesso */ }
  items.sort((a, b) => a.key.localeCompare(b.key));
  return items;
}

export function clearLocalStorage(prefix?: string): number {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (!prefix || key.startsWith(prefix))) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch { /* noop */ }
  return keys.length;
}

// --------------------------------------------------------------- backup

export function backupLocalStorage(): string {
  const data: Record<string, string> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key) data[key] = localStorage.getItem(key) ?? "";
    }
  } catch { /* noop */ }
  return JSON.stringify({ app: "NEXORA AI", at: Date.now(), data }, null, 2);
}
