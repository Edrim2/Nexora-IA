# NEXORA CORE — servidor, autenticação e deploy

O CORE é o Worker em `server/` que guarda a chave do provedor do lado do
servidor. O app nunca precisa da chave: ele chama `/api/chat` com um token
de dispositivo.

## Endpoints

| Endpoint | Auth | O que faz |
|---|---|---|
| `GET /api/health` | pública | status, versão, se o D1 está ligado (`deviceAuth`) e se o provedor cloud está configurado |
| `POST /api/devices/register` | aberta por padrão; se `CORE_ADMIN_TOKEN` existir, exige esse Bearer de admin | cria dispositivo e devolve `{deviceId, token}` — o token cru aparece **só nesta resposta**; no banco fica o hash SHA-256 |
| `POST /api/devices/revoke` | token do dispositivo | marca `revoked_at`; o token para de funcionar na próxima chamada |
| `POST /api/chat` | token do dispositivo | valida (30/min por dispositivo), valida as mensagens e repassa ao provedor (`CLOUD_API_URL/KEY/MODEL`) |

Comportamentos importantes:

- **Fail-closed**: sem o binding D1 (`DB`), `/api/chat` e o registro
  retornam **503** — nada de chat público sem autenticação por acidente.
- Sem token ou com token revogado: **401**.
- Acima de 30 requisições/min por dispositivo: **429** com `retryAfter` no
  corpo e no header `Retry-After`.
- O adaptador Vercel (`server/api/[...path].ts`) não tem D1, então lá o
  chat responde 503 de propósito. O caminho de produção é o Worker.

## Variáveis / secrets

| Nome | Onde | Descrição |
|---|---|---|
| `CLOUD_API_URL` | secret | endpoint OpenAI-compatible do provedor |
| `CLOUD_API_KEY` | secret | chave do provedor (só no servidor) |
| `CLOUD_MODEL` | secret | modelo usado |
| `CORE_ADMIN_TOKEN` | secret (opcional) | se definido, só ele registra dispositivos |
| `CORE_VERSION` | var no `wrangler.toml` | versão exibida no `/api/health` |

Localmente, copie `server/.dev.vars.example` para `server/.dev.vars`
(ignorado pelo git) e preencha. Em produção: `npx wrangler secret put <NOME>`.

## Setup local

```bash
cd server
npm install
cp .dev.vars.example .dev.vars   # preencha URL/chave/modelo do provedor
npx wrangler d1 create nexora-core-db   # uma vez; copie o database_id para o wrangler.toml
npx wrangler d1 migrations apply nexora-core-db --local
npm run dev   # wrangler dev -> http://localhost:8787
```

Testar manualmente:

```bash
# 1) gerar um token de dispositivo
curl -X POST http://localhost:8787/api/devices/register \
  -H 'Content-Type: application/json' -d '{"name":"Meu celular"}'
# -> {"deviceId":"...","token":"..."}  (guarde o token!)

# 2) conversar com o token
curl -X POST http://localhost:8787/api/chat \
  -H 'Content-Type: application/json' -H 'Authorization: Bearer <TOKEN>' \
  -d '{"messages":[{"role":"user","content":"oi"}]}'

# 3) revogar quando quiser
curl -X POST http://localhost:8787/api/devices/revoke \
  -H 'Authorization: Bearer <TOKEN>'
```

## Deploy

```bash
cd server
npx wrangler secret put CLOUD_API_URL
npx wrangler secret put CLOUD_API_KEY
npx wrangler secret put CLOUD_MODEL
npx wrangler secret put CORE_ADMIN_TOKEN   # recomendado antes de divulgar a URL
npx wrangler d1 migrations apply nexora-core-db --remote
npm run deploy
```

Ou pelos workflows existentes: **NEXORA CORE - D1 Migrations** (manual,
aplica as migrações remotas) e **Deploy NEXORA CORE** (push em `server/**`
ou manual; precisa dos secrets `CLOUDFLARE_API_TOKEN` /
`CLOUDFLARE_ACCOUNT_ID` no GitHub).

## No app

Configurações → **Fonte da nuvem: NEXORA CORE** → URL do Worker →
**Gerar token do dispositivo** (ou cole um token gerado pelo admin) →
**Salvar**. O token fica só neste aparelho (localStorage da config) e é
enviado como `Authorization: Bearer ...` pelo `CloudEngine`. Sem token, a
resposta 401 vira mensagem amigável na tela ("chave inválida ou sem
permissão… confira… ou volte para Grátis sem chave" — ajuste o texto se
preferir outro caminho).

## Segurança operacional

- Defina `CORE_ADMIN_TOKEN` antes de divulgar a URL do Worker; sem ele,
  qualquer pessoa com a URL registra um dispositivo e consome sua cota do
  provedor (o rate-limit é por dispositivo, não global).
- Revogue tokens perdidos via `/api/devices/revoke`.
- O `database_id` no `wrangler.toml` é o **seu** banco na sua conta
  Cloudflare; o placeholder zerado precisa ser substituído pelo id real
  retornado pelo `wrangler d1 create` antes do primeiro deploy útil.
