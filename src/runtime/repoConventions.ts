/**
 * Convenções por repositório: regras que a NEXORA deve seguir naquele projeto
 * (ex.: "use node --test", "não mexa em generated/"). Entram no contexto da missão.
 */
import type { MemoryStorage } from "./repoMemory.ts";

export const REPO_CONVENTIONS_KEY = "nexora.repo.conventions.v1";
export const MAX_CONVENTIONS_CHARS = 2000;
const MAX_REPOS = 30;

type ConventionsMap = Record<string, string>;

function defaultStorage(): MemoryStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function loadMap(storage: MemoryStorage | null = defaultStorage()): ConventionsMap {
  if (!storage) return {};
  try {
    const raw = storage.getItem(REPO_CONVENTIONS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>)
        .filter(([, value]) => typeof value === "string")
        .slice(0, MAX_REPOS)
    ) as ConventionsMap;
  } catch {
    return {};
  }
}

function saveMap(map: ConventionsMap, storage: MemoryStorage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(REPO_CONVENTIONS_KEY, JSON.stringify(map));
  } catch {
    try { storage.removeItem(REPO_CONVENTIONS_KEY); } catch { /* desiste */ }
  }
}

export function loadRepoConventions(repo: string, storage?: MemoryStorage): string {
  return loadMap(storage)[repo.trim().toLowerCase()] ?? "";
}

export function saveRepoConventions(repo: string, text: string, storage?: MemoryStorage): string {
  const key = repo.trim().toLowerCase();
  if (!key) return "";
  const clean = (text ?? "").slice(0, MAX_CONVENTIONS_CHARS).trim();
  const map = loadMap(storage);
  if (clean) map[key] = clean;
  else delete map[key];
  saveMap(map, storage);
  return clean;
}

export function clearRepoConventions(repo: string, storage?: MemoryStorage): void {
  saveRepoConventions(repo, "", storage);
}
