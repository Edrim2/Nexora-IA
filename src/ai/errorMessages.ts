// Traduz o erro técnico dos engines para uma mensagem em português com
// próximo passo. Os engines já levantam mensagens úteis (HTTP NNN, chave
// inválida, "não configurado"...); aqui só mapeamos para a ação do usuário.

export function toUserErrorMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === "AbortError") {
    return "Operação cancelada.";
  }

  const raw =
    error instanceof Error ? error.message.trim() : String(error ?? "").trim();
  const lower = raw.toLowerCase();

  if (lower.includes("abort") || lower.includes("cancelada")) {
    return "Operação cancelada.";
  }

  // Servidor CORE sem provedor configurado (server/src/providers.ts).
  if (lower.includes("não configurado") || lower.includes("nao configurado")) {
    return "O servidor de IA está sem provedor configurado. Quem administra o servidor precisa definir CLOUD_API_URL, CLOUD_API_KEY e CLOUD_MODEL.";
  }

  // Motor não disponível no modo escolhido (EngineUnavailableError).
  if (lower.includes("não está disponível") || lower.includes("nao esta disponivel")) {
    return "Este motor não está disponível agora. Confira em Configurações → Usar motor e o status Local/Cloud na barra lateral.";
  }

  const statusMatch = raw.match(/HTTP\s+(\d{3})/i);
  const status = statusMatch ? Number(statusMatch[1]) : null;

  if (status === 401 || status === 403 || lower.includes("invalid api key") || lower.includes("incorrect api key") || lower.includes("chave de api") || lower.includes("unauthorized")) {
    return "Chave inválida ou sem permissão. Confira a chave nas Configurações para este provedor — ou volte para “Grátis sem chave”.";
  }

  if (status === 429 || lower.includes("rate limit") || lower.includes("too many requests") || lower.includes("limite de requisições") || lower.includes("limite de requisicoes")) {
    return "O provedor atingiu o limite de requisições agora. Espere alguns segundos e tente novamente.";
  }

  if (status === 404 || lower.includes("model_not_found") || lower.includes("modelo") && lower.includes("encontr")) {
    return "Modelo ou endereço não encontrado. Confira o modelo selecionado e a URL do servidor nas Configurações.";
  }

  if (status !== null && status >= 500) {
    return "O provedor/servidor respondeu com erro interno. Tente de novo em alguns instantes; se for o seu servidor local, confirme se ele está rodando.";
  }

  if (
    lower.includes("fetch failed") ||
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("network error") ||
    lower.includes("load failed") ||
    lower.includes("internet") ||
    lower.includes("conexão") ||
    lower.includes("conexao")
  ) {
    return "Não consegui alcançar o provedor/servidor. Verifique sua internet; se estiver usando servidor local (Ollama/llama.cpp), confirme se ele está ligado e no endereço certo.";
  }

  if (lower.includes("timeout") || lower.includes("demorou")) {
    return "O modelo demorou demais para responder. Tente uma pergunta mais curta ou verifique se o servidor local está sobrecarregado.";
  }

  // Desconhecido: preserva o texto que o engine levantou (já vem em português
  // na maioria dos casos), sem inventar diagnóstico.
  return raw || "Erro desconhecido. Tente novamente.";
}
