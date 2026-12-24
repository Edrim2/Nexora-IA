# NEXORA CORE · deploy do modelo próprio (`nexora-1`)

O gateway é um proxy OpenAI-compatible: expõe o modelo público `nexora-1` e
roteia para um upstream real (Workers AI da Cloudflare ou qualquer servidor
OpenAI-compatible, inclusive vLLM servindo um LoRA treinado).

**Sem upstream configurado, o gateway responde 503 e não simula respostas.**

## Opção 1 · Cloudflare Workers AI (mais rápida, sem GPU)

1. Crie uma conta na Cloudflare e gere um token com permissão `Workers Scripts: Edit`,
   `Workers AI: Read` e `D1: Edit` em https://dash.cloudflare.com/profile/api-tokens.
2. Exporte `CLOUDFLARE_API_TOKEN` e rode:

```bash
cd server
npm ci
chmod +x scripts/setup-cloudflare.sh
./scripts/setup-cloudflare.sh
```

O script cria o banco D1 para rate limit, grava o `database_id` em `wrangler.toml`,
pede a chave `NEXORA_API_KEY` e publica o Worker.

3. No app NEXORA, em Configurações → NEXORA:
   - URL base: `https://nexora-core.<sua-conta>.workers.dev/v1`
   - Chave: a mesma `NEXORA_API_KEY`
   - Modelo: `nexora-1`

Para usar um modelo mais forte que o padrão do Workers AI, defina
`NEXORA_UPSTREAM_MODEL` (ex.: `@cf/qwen/qwen2.5-coder-32b-instruct` ou
`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) e configure também
`CLOUD_API_URL` + `CLOUD_API_KEY` se for um provedor externo.

## Opção 2 · VPS / Docker com modelo aberto (ou LoRA próprio)

1. Copie `.env.example` para `.env` e preencha:

```env
NEXORA_API_KEY=uma-chave-longa-e-aleatoria
NEXORA_MODEL=nexora-1
CLOUD_API_URL=http://127.0.0.1:8000/v1/chat/completions
CLOUD_API_KEY=chave-do-vllm
NEXORA_UPSTREAM_MODEL=seu-modelo-ou-adapter-lora
ALLOWED_ORIGINS=https://localhost,capacitor://localhost,http://localhost
```

2. Rode `docker compose up -d --build` (ou `npm run build:node && npm start`).
3. Teste:

```bash
curl http://127.0.0.1:8787/api/health
curl -H "Authorization: Bearer $NEXORA_API_KEY" http://127.0.0.1:8787/v1/models
curl -H "Authorization: Bearer $NEXORA_API_KEY" -H "Content-Type: application/json" \
  -d '{"model":"nexora-1","messages":[{"role":"user","content":"oi"}],"stream":true}' \
  http://127.0.0.1:8787/v1/chat/completions
```

## Endpoints

| Rota | O que faz |
| --- | --- |
| `GET /api/health` | status e qual upstream está ativo |
| `GET /v1/models` | modelos públicos e capacidades (exige Bearer) |
| `POST /v1/chat/completions` | chat completion, com `stream: true` ou `false` (exige Bearer) |
| `POST /api/chat` | contrato legado `{ messages }` |

## Segurança

- `NEXORA_API_KEY` é obrigatória para `/v1/*`.
- `ALLOWED_ORIGINS` restringe CORS (vazio = `*`). O app Android usa
  `http://localhost` / `capacitor://localhost`; inclua as origens que usa.
- Sem `DB` (D1) não há rate limit; configure D1 ou `RATE_LIMIT` antes de expor
  o gateway publicamente.

## Testes

```bash
npm test
npm run typecheck
```
