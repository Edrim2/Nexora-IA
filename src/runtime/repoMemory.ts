/**
 * Memória por repositório: o que a NEXORA aprendeu trabalhando em cada projeto.
 *
 * Guarda um resumo curto por missão (objetivo + resultado), com limite de
 * entradas para não crescer sem controle. O armazenamento é injetável nos
 * testes; no app usa `localStorage`.
 */
export interface RepoMemoryEntry {
  at: number;
  goal: string;
  summary: string;
}

export interface MemoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const REPO_MEMORY_KEY = "nexora.repo.memory.v1";
export const MAX_ENTRIES_PER_REPO = 6;
export const MAX_REPOS = 30;
const MAX_GOAL = 200;
const MAX_SUMMARY = 600;

type RepoMemoryMap = Record<string, RepoMemoryEntry[]>;

function defaultStorage(): MemoryStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function loadMap(storage: MemoryStorage | null = defaultStorage()): RepoMemoryMap {
  if (!storage) return {};
  try {
    const raw = storage.getItem(REPO_MEMORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};

    const out: RepoMemoryMap = {};
    for (const [repo, entries] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(entries)) continue;
      out[repo] = entries
        .filter((entry): entry is RepoMemoryEntry =>
          !!entry && typeof entry === "object" &&
          typeof (entry as RepoMemoryEntry).goal === "string" &&
          typeof (entry as RepoMemoryEntry).summary === "string")
        .slice(0, MAX_ENTRIES_PER_REPO);
    }
    return out;
  } catch {
    return {};
  }
}

function saveMap(map: RepoMemoryMap, storage: MemoryStorage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(REPO_MEMORY_KEY, JSON.stringify(map));
  } catch {
    // Sem espaço: descarta os repositórios mais antigos e tenta de novo.
    const repos = Object.keys(map);
    if (repos.length <= 1) return;
    const trimmed: RepoMemoryMap = {};
    for (const repo of repos.slice(-Math.ceil(repos.length / 2))) trimmed[repo] = map[repo];
    try { storage.setItem(REPO_MEMORY_KEY, JSON.stringify(trimmed)); } catch { /* desiste */ }
  }
}

export function repoKey(owner: string, repo: string): string {
  return `${owner}/${repo}`.trim().toLowerCase();
}

export function loadRepoMemory(repo: string, storage?: MemoryStorage): RepoMemoryEntry[] {
  return loadMap(storage)[repo] ?? [];
}

export function addRepoMemory(
  repo: string,
  entry: { goal: string; summary: string; at?: number },
  storage?: MemoryStorage
): RepoMemoryEntry[] {
  const map = loadMap(storage);
  const clean: RepoMemoryEntry = {
    at: entry.at ?? Date.now(),
    goal: entry.goal.trim().slice(0, MAX_GOAL),
    summary: entry.summary.trim().slice(0, MAX_SUMMARY)
  };
  const list = [clean, ...(map[repo] ?? [])].slice(0, MAX_ENTRIES_PER_REPO);
  map[repo] = list;

  // Limita o total de repositórios guardados (mantém os últimos usados).
  const repos = Object.keys(map);
  if (repos.length > MAX_REPOS) {
    repos
      .sort((a, b) => (map[b][0]?.at ?? 0) - (map[a][0]?.at ?? 0))
      .slice(MAX_REPOS)
      .forEach(old => { delete map[old]; });
  }

  saveMap(map, storage);
  return list;
}

export function clearRepoMemory(repo: string, storage?: MemoryStorage): void {
  const map = loadMap(storage);
  delete map[repo];
  saveMap(map, storage);
}
