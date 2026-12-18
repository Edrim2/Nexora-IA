import { EngineUnavailableError, type AIEngine, type GenerateOptions, type GenerateResult } from "./types.ts";
import type { ProviderRegistry } from "./ProviderRegistry.ts";

/**
 * `AutoProviderEngine` — fallback automático entre provedores REAIS.
 *
 * - Percorre `registry.list()` na ordem (local primeiro por padrão).
 * - Pula provedor indisponível (`isAvailable()===false`).
 * - Em falha de `generate`, tenta o próximo provedor real.
 * - **Não** inventa provedor, **não** usa pago, **não** simula, **não** faz fallback pra resposta vazia.
 * - Cancelamento (`AbortError`/`signal.aborted`) **não** cai pra outro provedor.
 * - Sem provedor disponível → `EngineUnavailableError("auto")`.
 *
 * Só funciona se houver pelo menos uma segunda opção real registrada.
 */
export class AutoProviderEngine implements AIEngine {
  readonly id = "auto";

  private readonly registry: ProviderRegistry;
  constructor(registry: ProviderRegistry) { this.registry = registry; }

  async isAvailable(): Promise<boolean> {
    for (const provider of this.registry.list()) {
      try { if (await provider.engine.isAvailable()) return true; } catch { /* ignore */ }
    }
    return false;
  }

  async generate(prompt: string, options: GenerateOptions): Promise<GenerateResult> {
    if (options.signal?.aborted) throw new DOMException("Operação cancelada.", "AbortError");

    const providers = this.registry.list();
    let lastError: unknown = null;

    for (const provider of providers) {
      if (options.signal?.aborted) throw new DOMException("Operação cancelada.", "AbortError");

      let available = false;
      try { available = await provider.engine.isAvailable(); } catch { available = false; }
      if (!available) continue;

      try {
        return await provider.engine.generate(prompt, options);
      } catch (error) {
        if (options.signal?.aborted) throw error;
        if (isAbortError(error)) throw error; // cancelamento não cai pra outro
        lastError = error; // provedor falhou; tenta próximo real
      }
    }

    if (lastError instanceof Error) throw lastError;
    throw new EngineUnavailableError("de IA (configure um provedor em Configurações → IA)");
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/** `true` se há pelo menos uma segunda opção real registrada. */
export async function hasFallback(registry: ProviderRegistry): Promise<boolean> {
  let count = 0;
  for (const provider of registry.list()) {
    try { if (await provider.engine.isAvailable()) count++; } catch { /* ignore */ }
  }
  return count >= 2;
}
