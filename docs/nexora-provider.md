# Provedor próprio NEXORA e modelo `nexora-1`

O NEXORA AI usa por padrão o provedor próprio **NEXORA** com o modelo próprio
**`nexora-1`**. O antigo motor local (`llama.cpp` em `127.0.0.1:9931`) foi
removido do app porque travava e era lento no aparelho.

## Configuração no app

Abra **Configurações → IA · Configurações** (barra lateral → Configurações):

- **Provedor de IA** — `NEXORA (próprio)`, `GitHub Copilot` ou `Servidor próprio`.
- **Modelo próprio da NEXORA** — padrão `nexora-1` (editável).
- **Endpoint do provedor NEXORA** — padrão `https://api.nexora.ai/v1`.
- **Chave da API NEXORA** — enviada como `Authorization: Bearer <chave>`.
- Botões **Listar modelos**, **Testar conexão** e **Salvar configurações**.

As escolhas ficam em `localStorage` na chave `nexora.ai.settings.v1`.
O token antigo `nexora.copilot.token` é migrado automaticamente.

## Contrato do provedor NEXORA

Base configurável (padrão `https://api.nexora.ai/v1`). Compatível com OpenAI Chat Completions:

### `POST /chat/completions`

Cabeçalhos:

```
Content-Type: application/json
Authorization: Bearer <chave>
```

Corpo:

```json
{
  "model": "nexora-1",
  "messages": [
    { "role": "system", "content": "..." },
    { "role": "history", "content": "..." },
    { "role": "user", "content": "..." }
  ],
  "max_tokens": 512,
  "temperature": 0.7,
  "stream": false
}
```

Resposta esperada:

```json
{
  "model": "nexora-1",
  "choices": [
    { "message": { "content": "resposta" } }
  ]
}
```

Também é aceito `{ "text": "resposta", "model": "..." }`.

### `GET /models`

Lista os modelos disponíveis no formato:

```json
{ "data": [{ "id": "nexora-1" }] }
```

O modelo configurado (`nexora-1` por padrão) aparece sempre na lista do app.

## Sem servidor/credenciais

O app não embute pesos de modelo nem simula respostas. Sem endpoint/chave
válidos, o provedor NEXORA aparece como indisponível, o chat mostra o aviso de
configuração e a geração falha com erro explícito. O backend do modelo
`nexora-1` precisa estar hospedado no endpoint configurado (infraestrutura
NEXORA oficial ou gateway próprio).
