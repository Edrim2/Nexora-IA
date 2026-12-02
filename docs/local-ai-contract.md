# Contrato LocalAI v1.0.0

Ver `native/android/LocalAIContract.md` (fonte de verdade).

Resumo:

- Plugin Capacitor `LocalAI`.
- `getStatus()`.
- `generate({ prompt, history?, maxTokens?, temperature?, systemPrompt?, requestId? })`.
- `prompt` obrigatório; `history[].role ∈ {system,user,assistant}`; limites documentados.
- **Campo `payload` removido.**
- Nativo → `llama.cpp` `POST http://127.0.0.1:9931/v1/chat/completions`.
- Sem servidor local, `available=false` e `generate` rejeita. Nenhuma resposta simulada.
- Nenhum nome de modelo é inventado (`model` = `null` quando desconhecido).
- Nenhuma chave/token trafega por este contrato.

Fallback Web/Node sem plugin nativo: `POST {base}/v1/chat/completions` com o mesmo corpo.
