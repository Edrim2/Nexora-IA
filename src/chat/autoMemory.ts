/**
 * Extração automática de memórias a partir de um turno de conversa.
 *
 * Roda em segundo plano DEPOIS da resposta (não atrasa o chat) e só grava
 * sugestões PENDENTES — o usuário aceita/edita/descarta na tela Memória.
 * Qualquer falha é silenciosa: memória automática nunca quebra a conversa.
 */
import { getAiCore, loadAiSettings } from "../ai/aiSettings.ts";
import { generateForRole } from "../ai/roleRouting.ts";
import type { NexoraCore } from "../core/NexoraCore.ts";
import type { KeyValueStore } from "./memory.ts";
import { loadFacts } from "./memory.ts";
import { StorageService } from "../storage/StorageService.ts";
import {
  addPendingSuggestions,
  buildMemoryExtractionPrompt,
  existingMemoryLines,
  parseMemorySuggestions,
  type MemorySuggestion,
  type MemoryStorage
} from "../storage/autoMemory.ts";

export interface SuggestMemoriesOptions {
  store?: KeyValueStore;
  core?: NexoraCore;
  signal?: AbortSignal;
  /** Injeção para testes da gravação das sugestões. */
  pendingStore?: MemoryStorage;
  /** Injeção para testes: substitui a chamada ao modelo. */
  generate?: (prompt: string, systemPrompt: string) => Promise<string>;
  /** Injeção para testes: substitui o perfil carregado do storage. */
  profile?: { name: string; preferences: string; facts: string };
}

const EXTRACTION_SYSTEM_PROMPT =
  "Você extrai memórias duradouras sobre o usuário para um assistente pessoal. " +
  "Nunca invente, nunca guarde segredos e responda somente JSON válido.";

export async function suggestMemoriesFromTurn(
  userText: string,
  assistantText: string,
  options: SuggestMemoriesOptions = {}
): Promise<MemorySuggestion[]> {
  const user = userText.trim();
  if (user.length < 8 || user.startsWith("/")) return [];

  try {
    const profile = options.profile ?? new StorageService().loadProfile();
    const chatFacts = loadFacts(options.store);
    const existing = existingMemoryLines(profile, chatFacts);
    const prompt = buildMemoryExtractionPrompt(user, assistantText, existing);

    const generate = options.generate ?? (async (text: string, systemPrompt: string) => {
      return generateForRole(
        options.core ?? getAiCore(),
        loadAiSettings(),
        "chat",
        text,
        {
          history: [],
          signal: options.signal,
          maxTokens: 260,
          temperature: 0.1,
          systemPrompt
        }
      );
    });

    const raw = await generate(prompt, EXTRACTION_SYSTEM_PROMPT);
    if (options.signal?.aborted) return [];
    const parsed = parseMemorySuggestions(raw, user.slice(0, 160));
    if (parsed.length === 0) return [];
    return addPendingSuggestions(parsed, existing, options.pendingStore);
  } catch {
    return [];
  }
}
