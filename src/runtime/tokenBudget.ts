/**
 * Orçamentos de raciocínio e contexto configuráveis.
 *
 * Sem isso, plano (300), passo de código (2000), revisão (700) e contexto
 * (12 mil caracteres) ficavam travados e cortavam código no meio.
 */
export interface TokenBudgets {
  /** Tokens para o plano da missão. */
  planMaxTokens: number;
  /** Tokens para cada passo de código/ferramentas. */
  codeMaxTokens: number;
  /** Tokens para a revisão da entrega. */
  reviewMaxTokens: number;
  /** Reserva mínima de tokens para respostas do chat. */
  chatReserveTokens: number;
  /** Caracteres de contexto do repositório injetados na missão. */
  contextChars: number;
  /** Caracteres da última saída devolvidos à IA a cada passo. */
  outputChars: number;
}

export const TOKEN_BUDGET_DEFAULTS: TokenBudgets = {
  planMaxTokens: 800,
  // Jogos/apps completos precisam de passos maiores; a continuação automática
  // do construtor web e do loop de ações cobre respostas ainda maiores.
  codeMaxTokens: 8192,
  reviewMaxTokens: 1536,
  chatReserveTokens: 1024,
  contextChars: 24000,
  outputChars: 12000
};

const LIMITS: Record<keyof TokenBudgets, [number, number]> = {
  planMaxTokens: [150, 2000],
  codeMaxTokens: [512, 16000],
  reviewMaxTokens: [300, 3000],
  chatReserveTokens: [256, 2048],
  contextChars: [4000, 48000],
  outputChars: [3000, 24000]
};

export function normalizeTokenBudgets(input: Partial<Record<keyof TokenBudgets, unknown>> = {}): TokenBudgets {
  const result = { ...TOKEN_BUDGET_DEFAULTS };
  for (const key of Object.keys(LIMITS) as Array<keyof TokenBudgets>) {
    const raw = input[key];
    const [min, max] = LIMITS[key];
    const value = typeof raw === "number" ? raw : Number(raw);
    if (raw !== undefined && Number.isFinite(value)) {
      result[key] = Math.max(min, Math.min(max, Math.floor(value)));
    }
  }
  return result;
}
