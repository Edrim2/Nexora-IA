/**
 * Lições aprendidas pela NEXORA.
 *
 * Quando um passo falha e um passo seguinte corrige, guardamos o par
 * erro → método que funcionou. Na próxima vez, a assinatura do erro encontra
 * a lição e ela entra no prompt.
 *
 * Puro no núcleo (armazenamento injetável) e testável.
 */
import type { MemoryStorage } from "./repoMemory.ts";

export interface Lesson {
  id: string;
  /** Repositório (`owner/repo`), `modelo:<id>` ou `geral`. */
  scope: string;
  errorSignature: string;
  method: string;
  successes: number;
  lastUsed: number;
  createdAt: number;
  source: string;
}

export const LESSONS_KEY = "nexora.lessons.v1";
export const MAX_LESSONS = 200;
const MAX_METHOD = 400;
const MAX_SIGNATURE = 160;

function defaultStorage(): MemoryStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Normaliza o erro para reconhecer o mesmo problema depois. */
export function errorSignature(command: string, error: string): string {
  const cmd = (command ?? "").trim().toLowerCase().split(/\s+/).slice(0, 2).join(" ");
  const line = (error ?? "")
    .split("\n")
    .map(item => item.trim())
    .find(item => item.length > 0 && !/^\[exit \d+\]$/.test(item)) ?? "";

  const normalized = line
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, "url")
    .replace(/['"`][^'"`]*['"`]/g, "x")
    .replace(/([a-z]:)?[\\/][\w./\\-]+/g, "path")
    .replace(/\b\d+\b/g, "n")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);

  return `${cmd}|${normalized}`.slice(0, MAX_SIGNATURE);
}

export function loadLessons(storage: MemoryStorage | null = defaultStorage()): Lesson[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(LESSONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Lesson =>
        !!item && typeof item === "object" &&
        typeof (item as Lesson).errorSignature === "string" &&
        typeof (item as Lesson).method === "string" &&
        typeof (item as Lesson).scope === "string")
      .slice(0, MAX_LESSONS);
  } catch {
    return [];
  }
}

export function saveLessons(list: readonly Lesson[], storage: MemoryStorage | null = defaultStorage()): void {
  if (!storage) return;
  const capped = [...list]
    .sort((a, b) => b.successes - a.successes || b.lastUsed - a.lastUsed)
    .slice(0, MAX_LESSONS);
  try {
    storage.setItem(LESSONS_KEY, JSON.stringify(capped));
  } catch {
    try { storage.setItem(LESSONS_KEY, JSON.stringify(capped.slice(0, 40))); } catch { /* desiste */ }
  }
}

/** Acrescenta (ou reforça) uma lição. Mesmo erro + mesmo método incrementa o sucesso. */
export function addLesson(
  list: readonly Lesson[],
  input: { scope: string; errorSignature: string; method: string; source?: string; at?: number }
): Lesson[] {
  const at = input.at ?? Date.now();
  const method = input.method.trim().slice(0, MAX_METHOD);
  const signature = input.errorSignature.trim().slice(0, MAX_SIGNATURE);
  if (!method || !signature) return [...list];

  const existing = list.findIndex(item =>
    item.scope === input.scope &&
    item.errorSignature === signature &&
    item.method === method
  );

  if (existing !== -1) {
    const next = [...list];
    next[existing] = {
      ...next[existing],
      successes: next[existing].successes + 1,
      lastUsed: at
    };
    return next;
  }

  return [{
    id: `ls${at.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    scope: input.scope,
    errorSignature: signature,
    method,
    successes: 1,
    lastUsed: at,
    createdAt: at,
    source: (input.source ?? "").slice(0, 200)
  }, ...list];
}

export const LESSON_MAX_AGE_DAYS = 45;
const DAY_MS = 86_400_000;

/** Lição antiga e pouco usada expira; as que já funcionaram 3+ vezes ficam. */
export function isLessonFresh(lesson: Lesson, now = Date.now(), maxAgeDays = LESSON_MAX_AGE_DAYS): boolean {
  if (lesson.successes >= 3) return true;
  return now - lesson.lastUsed <= maxAgeDays * DAY_MS;
}

export function lessonsForScope(list: readonly Lesson[], scope: string, limit = 8): Lesson[] {
  return list
    .filter(item => isLessonFresh(item))
    .filter(item => item.scope === scope || item.scope === "geral")
    .sort((a, b) => b.successes - a.successes || b.lastUsed - a.lastUsed)
    .slice(0, limit);
}

/** Lições que casam com a assinatura do erro (mesma assinatura exata). */
export function findLessons(list: readonly Lesson[], signature: string, scope?: string, limit = 3): Lesson[] {
  return list
    .filter(item => isLessonFresh(item))
    .filter(item => item.errorSignature === signature && (!scope || item.scope === scope || item.scope === "geral"))
    .sort((a, b) => b.successes - a.successes || b.lastUsed - a.lastUsed)
    .slice(0, limit);
}

export function formatLessons(lessons: readonly Lesson[], maxChars = 1200): string {
  if (lessons.length === 0) return "";
  const lines: string[] = ["Lições de experiências anteriores (use se fizer sentido):"];
  let used = lines[0].length;
  for (const lesson of lessons) {
    const line = `- ${lesson.errorSignature} → ${lesson.method}`;
    if (used + line.length + 1 > maxChars) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join("\n");
}

export function clearLessons(storage: MemoryStorage | null = defaultStorage()): void {
  try { storage?.removeItem(LESSONS_KEY); } catch { /* noop */ }
}
