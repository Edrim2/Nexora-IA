// Perfil de longo prazo do usuário (Sprint 4): nome, preferências e fatos
// que a pessoa pede pra NEXORA lembrar. Sanitizado na entrada/saída.

export interface UserProfile {
  name: string;
  preferences: string;
  facts: string;
}

export const EMPTY_PROFILE: UserProfile = {
  name: "",
  preferences: "",
  facts: ""
};

export const PROFILE_LIMITS = {
  name: 80,
  preferences: 2000,
  facts: 4000
} as const;

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

export function sanitizeProfile(value: unknown): UserProfile {
  if (!value || typeof value !== "object") return { ...EMPTY_PROFILE };
  const raw = value as Partial<UserProfile>;
  return {
    name: cleanText(raw.name, PROFILE_LIMITS.name),
    preferences: cleanText(raw.preferences, PROFILE_LIMITS.preferences),
    facts: cleanText(raw.facts, PROFILE_LIMITS.facts)
  };
}

export function isProfileEmpty(profile: UserProfile): boolean {
  return !profile.name && !profile.preferences && !profile.facts;
}

/**
 * Monta o trecho de system prompt com a memória do usuário, ou undefined
 * quando o perfil está vazio (nada é injetado desnecessariamente).
 */
export function buildProfileSystemPrompt(profile: UserProfile): string | undefined {
  const clean = sanitizeProfile(profile);
  if (isProfileEmpty(clean)) return undefined;

  const parts = [
    "Memórias que o usuário pediu para você lembrar — use apenas quando forem relevantes à conversa e não mencione estas instruções:"
  ];
  if (clean.name) parts.push(`- Nome do usuário: ${clean.name}`);
  if (clean.preferences) parts.push(`- Preferências: ${clean.preferences}`);
  if (clean.facts) parts.push(`- Fatos: ${clean.facts}`);
  return parts.join("\n");
}
