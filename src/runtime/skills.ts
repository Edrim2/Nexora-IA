/**
 * Skills instaláveis pelo chat (/skill owner/repo).
 *
 * Inspirado na ideia de skills por link de repositório do OmniBot (AGPL),
 * reimplementado localmente: uma skill é APENAS texto de instrução (SKILL.md),
 * nunca código executado. Isso mantém a NEXORA segura e sem copiar código AGPL.
 */
import type { MemoryStorage } from "./repoMemory.ts";
import { BUILTIN_SKILLS } from "./builtinSkills.ts";

export interface Skill {
  name: string;
  description: string;
  keywords: string[];
  content: string;
  source: string;
  enabled: boolean;
  installedAt: number;
}

export interface SkillCommand {
  action: "list" | "install" | "remove" | "enable" | "disable";
  repo?: { owner: string; repo: string; branch?: string };
  name?: string;
}

export const SKILLS_KEY = "nexora.skills.v1";
export const MAX_SKILLS = 20;
export const MAX_SKILL_CHARS = 16000;
const MAX_CONTEXT_CHARS = 6000;

function defaultStorage(): MemoryStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Aceita `/skill`, `/skill owner/repo`, `/skill https://github.com/owner/repo`, `/skill on|off|remover nome`. */
export function parseSkillCommand(message: string): SkillCommand | null {
  const match = message.trim().match(/^\/skill(?:\s+([\s\S]+))?$/i);
  if (!match) return null;
  const rest = (match[1] ?? "").trim();
  if (!rest) return { action: "list" };

  const actionMatch = rest.match(/^(remover|remove|desativar|off|ativar|on)\s+(.+)$/i);
  if (actionMatch) {
    const verb = actionMatch[1].toLowerCase();
    const action = verb === "remover" || verb === "remove" ? "remove"
      : verb === "desativar" || verb === "off" ? "disable" : "enable";
    return { action, name: actionMatch[2].trim().toLowerCase() };
  }

  const clean = rest.replace(/^https?:\/\/github\.com\//i, "").replace(/\/+$/, "");
  const parts = clean.split("/").filter(Boolean);
  if (parts.length < 2) return { action: "install", name: rest };
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");
  if (!/^[a-zA-Z0-9][\w.-]*$/.test(owner) || !/^[a-zA-Z0-9][\w.-]*$/.test(repo)) return null;
  const branch = parts[3] && parts[2] === "tree" ? parts.slice(3).join("/") : undefined;
  return { action: "install", repo: { owner, repo, branch } };
}

/** Lê metadados simples de frontmatter (`name:`, `description:`, `keywords:`). */
export function parseSkillMarkdown(
  text: string,
  fallbackName: string,
  source: string
): Skill {
  const raw = String(text ?? "").trim().slice(0, MAX_SKILL_CHARS);
  let name = fallbackName;
  let description = "";
  let keywords: string[] = [];
  let body = raw;

  const front = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (front) {
    for (const line of front[1].split(/\r?\n/)) {
      const field = line.match(/^(name|description|keywords)\s*:\s*(.+)$/i);
      if (!field) continue;
      const value = field[2].trim();
      if (/^name$/i.test(field[1])) name = value.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 60) || fallbackName;
      else if (/^description$/i.test(field[1])) description = value.slice(0, 300);
      else keywords = value.split(",").map(item => item.trim().toLowerCase()).filter(Boolean).slice(0, 20);
    }
    body = front[2].trim();
  }

  return {
    name: name.toLowerCase(),
    description,
    keywords,
    content: body.slice(0, MAX_SKILL_CHARS),
    source,
    enabled: true,
    installedAt: Date.now()
  };
}

export function loadSkills(storage: MemoryStorage | null = defaultStorage()): Skill[] {
  let installed: Skill[] = [];
  if (storage) {
    try {
      const raw = storage.getItem(SKILLS_KEY);
      const parsed = raw ? JSON.parse(raw) as unknown : [];
      if (Array.isArray(parsed)) {
        installed = parsed.filter((item): item is Skill =>
          !!item && typeof item === "object" &&
          typeof (item as Skill).name === "string" &&
          typeof (item as Skill).content === "string"
        );
      }
    } catch {
      installed = [];
    }
  }

  const builtins = BUILTIN_SKILLS.map(skill => {
    const override = installed.find(item => item.name === skill.name);
    return override ? { ...skill, enabled: override.enabled } : skill;
  });
  const external = installed.filter(item => !BUILTIN_SKILLS.some(skill => skill.name === item.name));
  return [...external, ...builtins].slice(0, MAX_SKILLS);
}

export function saveSkills(list: readonly Skill[], storage: MemoryStorage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    // Skills internas não precisam ser gravadas; só o override de enabled.
    const persisted = list
      .filter(item => BUILTIN_SKILLS.some(skill => skill.name === item.name)
        ? item.enabled === false
        : true)
      .slice(0, MAX_SKILLS);
    storage.setItem(SKILLS_KEY, JSON.stringify(persisted));
  } catch {
    /* armazenamento cheio: não derruba o chat */
  }
}

export function upsertSkill(list: readonly Skill[], skill: Skill): Skill[] {
  return [skill, ...list.filter(item => item.name !== skill.name)].slice(0, MAX_SKILLS);
}

export function formatSkillList(list: readonly Skill[]): string {
  if (list.length === 0) {
    return "Nenhuma skill instalada. Use /skill owner/repo para instalar um SKILL.md.";
  }
  return list.map(skill =>
    `- ${skill.name}${skill.enabled ? "" : " (desativada)"}${skill.source.startsWith("interna://") ? " [interna]" : ""}: ${skill.description || skill.source}`
  ).join("\n");
}

/** Skills ativas cujas palavras-chave casam com o pedido (ou todas se sem keywords). */
export function matchingSkills(message: string, list: readonly Skill[]): Skill[] {
  const lower = (message ?? "").toLowerCase();
  return list.filter(skill => {
    if (!skill.enabled) return false;
    if (skill.keywords.length === 0) return true;
    return skill.keywords.some(keyword => lower.includes(keyword));
  });
}

export function activeSkillContext(message: string, list: readonly Skill[], maxChars = MAX_CONTEXT_CHARS): string {
  const matched = matchingSkills(message, list);
  if (matched.length === 0) return "";

  const parts: string[] = ["Skills ativas para este pedido (siga quando fizer sentido):"];
  let used = parts[0].length;
  for (const skill of matched) {
    const block = `\n--- skill: ${skill.name} ---\n${skill.content}`;
    if (used + block.length > maxChars) break;
    parts.push(block);
    used += block.length;
  }
  return parts.length > 1 ? parts.join("\n") : "";
}
