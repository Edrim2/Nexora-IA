# Contrato único LocalAI (JS ↔ Android nativo ↔ llama.cpp)

Versão: **1.0.0** (`contractVersion`).

Este documento define **um único contrato** para a integração LocalAI.
Antes desta correção existia uma incompatibilidade real:

- `src/ai/LocalEngine.ts` enviava `{ payload: "<json-stringificado>" }`;
- `native/android/LocalAIPlugin.kt` lia `prompt` e `history` separadamente.

O campo `payload` nunca era lido pelo lado nativo. Resultado: o prompt real
nunca chegava ao `llama.cpp`, e o plugin rejeitava a chamada com
"A mensagem está vazia."

## Fronteira 1 — Web (TypeScript) → plugin nativo `LocalAI`

Plugin Capacitor: `LocalAI` (`@CapacitorPlugin(name = "LocalAI")`).

### `getStatus()`

Sem argumentos.

```json
{
  "available": true,
  "engine": "llama.cpp",
  "model": "nome-do-modelo-carregado-ou-null",
  "message": "Servidor local conectado.",
  "server": "http://127.0.0.1:9931",
  "contractVersion": "1.0.0"
}
```

`available` nunca é `true` sem resposta HTTP 200 de `GET /health`.
`model` só é preenchido se `GET /v1/models` responder com um modelo real;
caso contrário é `null`. **Nenhum nome de modelo é inventado.**

### `generate(request: LocalAIGenerateRequest)`

```json
{
  "prompt": "string (obrigatório)",
  "history": [
    { "role": "system | user | assistant", "content": "string" }
  ],
  "maxTokens": 512,
  "temperature": 0.7,
  "systemPrompt": "string (opcional)",
  "requestId": "string (opcional, ecoado na resposta)"
}
```

Validação (aplicada nos **dois** lados):

| Campo | Regra |
| --- | --- |
| `prompt` | obrigatório, `string`, `trim()` não vazio, ≤ `MAX_PROMPT_CHARS` (32000) |
| `history` | opcional, `array`, ≤ `MAX_HISTORY_ENTRIES` (100); padrão `[]` |
| `history[].role` | exatamente `system`, `user` ou `assistant` |
| `history[].content` | `string`, ≤ `MAX_MESSAGE_CHARS` (32000); entradas inválidas são **rejeitadas**, não silenciadas |
| `maxTokens` | inteiro 1…4096; padrão `DEFAULT_MAX_TOKENS` (512); inválido → rejeita |
| `temperature` | número 0…2; padrão 0.7; inválido → rejeita |
| `systemPrompt` | opcional, `string`, ≤ `MAX_SYSTEM_CHARS` (8000) |
| `requestId` | opcional, `string`, ≤ 128 |

`payload` **não faz mais parte do contrato.** Um campo `payload` extra é
ignorado; a chamada falha porque `prompt` está ausente. Nada é adivinhado.

Resposta:

```json
{
  "text": "string (não vazio)",
  "provider": "local",
  "engine": "llama.cpp",
  "model": "string ou null",
  "requestId": "eco ou null",
  "contractVersion": "1.0.0",
  "usage": { "promptTokens": 0, "completionTokens": 0, "totalTokens": 0 }
}
```

`usage` só é preenchido se o `llama.cpp` devolver `usage`; caso contrário é `null`.
Erros → `call.reject(mensagem)`; a Web recebe `Promise` rejeitada. Nenhuma
resposta vazia é devolvida como sucesso.

## Fronteira 2 — plugin nativo → llama.cpp (OpenAI-compatible)

Servidor local fixo: `http://127.0.0.1:9931`.

- `GET /health` → HTTP 200 ⇒ disponível.
- `GET /v1/models` → `{ data: [{ id: "..." }] }` (best-effort, só para nome).
- `POST /v1/chat/completions` com corpo:

```json
{
  "messages": [
    { "role": "system", "content": "..." },
    { "role": "user", "content": "..." }
  ],
  "max_tokens": 512,
  "temperature": 0.7,
  "chat_template_kwargs": { "enable_thinking": false }
}
```

Montagem das mensagens, na ordem:

1. `systemPrompt` (se presente) como `{ role: "system", ... }`;
2. entradas válidas de `history`, na ordem recebida;
3. `{ role: "user", content: prompt }`.

## Validação compartilhada

A lógica pura de validação/montagem existe em TypeScript em
`src/ai/localAiContract.ts` (`buildLocalAIRequest`, `validateChatMessage`,
`sanitizeHistory`, `extractText`, `extractUsage`, `CONTRACT_VERSION`,
`MAX_PROMPT_CHARS`, `MAX_MESSAGE_CHARS`, `MAX_HISTORY_ENTRIES`,
`MAX_SYSTEM_CHARS`, `DEFAULT_MAX_TOKENS`, `MAX_TOKENS`, `DEFAULT_TEMPERATURE`).

O Kotlin (`LocalAIPlugin.kt`) reimplementa as **mesmas regras** porque o lado
nativo não pode confiar no chamador. `tests/localAiContract.test.ts` cobre o
lado TS; o lado Kotlin é verificado compilando o plugin no CI
(`.github/workflows/android-apk.yml`).

## Fronteira 3 — Web sem plugin nativo (Web/Node)

Quando `Capacitor.isNativePlatform()` é `false` ou o plugin `LocalAI` não está
disponível, `src/ai/LocalEngine.ts` fala **direto** com o mesmo `llama.cpp`
(`POST {base}/v1/chat/completions`, `GET {base}/health`, `GET {base}/v1/models`)
usando o **mesmo** corpo da Fronteira 2 e o mesmo contrato de resposta.
Base padrão: `http://127.0.0.1:9931`, configurável.

## Segurança

- Nenhuma chave, token ou segredo trafega por este contrato.
- O servidor é sempre `127.0.0.1`; nenhuma porta externa é aberta.
- `requestId` é apenas correlação; não é usado para autorização.
