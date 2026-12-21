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

### GitHub Copilot

O provedor `GitHub Copilot` usa a API `https://api.githubcopilot.com` (Chat
Completions), com `Copilot-Integration-Id: copilot-developer-cli` e o token do
GitHub com acesso ao Copilot (`gho_`, `ghu_` ou fine-grained PAT `github_pat_`).
Tokens que exigem troca usam `GET https://api.github.com/copilot_internal/v2/token`.
O antigo **GitHub Models** (`models.github.ai`) foi descontinuado pelo GitHub em
30/07/2026 e não é mais usado. Modelo padrão: `gpt-4o`.

### Conexão nativa no Android

Os motores de IA usam `src/ai/aiFetch.ts`: no Android (`Capacitor.isNativePlatform()`)
a requisição é feita pelo `CapacitorHttp`, evitando CORS no WebView — o que antes
aparecia como **"Failed to fetch"**. Em web/Node usa `fetch` normal. Erros de rede
agora viram uma mensagem explícita em português.

### Repositório dos provedores

| Provedor | Endpoint padrão | Modelo padrão | Autenticação |
| --- | --- | --- | --- |
| NEXORA (próprio) | `https://api.nexora.ai/v1` | `nexora-1` | `Authorization: Bearer <chave>` |
| GitHub Copilot | `https://api.githubcopilot.com` | `gpt-4o` | token do GitHub com Copilot (troca automática quando exigida) |
| Servidor próprio | URL configurada (`/api/chat`) | configurável | opcional (`Bearer`) |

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

## Gateway NEXORA CORE (`server/`)

O Worker em `server/` (Cloudflare Workers) implementa o contrato do provedor
próprio NEXORA:

- `GET /v1/models` → lista `nexora-1` (nome definido em `NEXORA_MODEL`).
- `POST /v1/chat/completions` → exige `Authorization: Bearer <NEXORA_API_KEY>`,
  valida as mensagens/parâmetros e encaminha para um backend OpenAI-compatible
  configurado por variáveis de ambiente.
- `GET /api/health` mostra o estado real (`nexora.model`, `upstreamConfigured`,
  `apiKeyConfigured`).
- `POST /api/chat` continua existindo para compatibilidade.

### Variáveis

| Nome | Onde configurar | Função |
| --- | --- | --- |
| `NEXORA_MODEL` | `wrangler.toml` (`[vars]`) | Nome público do modelo (padrão `nexora-1`). |
| `NEXORA_API_KEY` | secret | Chave que o app envia no `Authorization: Bearer`. Sem ela, `/v1/*` responde 503/401. |
| `NEXORA_UPSTREAM_MODEL` | secret (opcional) | Modelo real no backend para o alias `nexora-1`. Fallback: `CLOUD_MODEL`. |
| `CLOUD_API_URL` | secret | URL completa do endpoint OpenAI-compatible `/chat/completions` do backend. |
| `CLOUD_API_KEY` | secret | Chave do backend. |
| `CLOUD_MODEL` | secret | Modelo padrão do backend (usado se `NEXORA_UPSTREAM_MODEL` não existir). |

O gateway **não inventa modelo**: o alias `nexora-1` é mapeado para o modelo
real configurado no backend. Sem `CLOUD_API_URL`/`CLOUD_API_KEY`/modelo, ele
responde 503 e não simula respostas.

Exemplo de backend OpenAI-compatible: um servidor vLLM/llama.cpp próprio,
Hugging Face Router, OpenRouter ou Azure AI Foundry — basta apontar `CLOUD_API_URL`
para o endpoint `/chat/completions` correspondente e `CLOUD_MODEL`/`NEXORA_UPSTREAM_MODEL`
para o modelo desejado.

### Rodar localmente

```bash
cd server
cat > .dev.vars <<'ENV'
NEXORA_API_KEY=troque-por-uma-chave-forte
NEXORA_UPSTREAM_MODEL=modelo-do-backend
CLOUD_API_URL=https://seu-backend/v1/chat/completions
CLOUD_API_KEY=chave-do-backend
CLOUD_MODEL=modelo-do-backend
ENV
npx wrangler dev
```

No app: Configurações → IA → provedor **NEXORA**, endpoint
`http://127.0.0.1:8787/v1`, chave igual a `NEXORA_API_KEY`, modelo `nexora-1`.

### Backend próprio (VPS/Docker) — recomendado para servidor próprio

O diretório `server/` inclui um servidor Node standalone (`src/node-server.ts`)
com o mesmo contrato do Worker, sem depender da Cloudflare:

```bash
cd server
cp .env.example .env
# edite .env: NEXORA_API_KEY, NEXORA_UPSTREAM_MODEL, CLOUD_API_URL, CLOUD_API_KEY, CLOUD_MODEL
docker compose up -d --build
curl http://127.0.0.1:8787/api/health
```

Sem Docker:

```bash
cd server
npm ci
npm run build:node
# variáveis de ambiente ou arquivo .env na pasta server/
npm start
```

O servidor escuta em `0.0.0.0:8787` por padrão (ajuste `HOST`/`PORT` no `.env`).
Coloque um proxy reverso com HTTPS na frente (ex.: Caddy ou Nginx):

```caddyfile
ia.seudominio.com {
    reverse_proxy 127.0.0.1:8787
}
```

No app: Configurações → IA → provedor **NEXORA**, endpoint
`https://ia.seudominio.com/v1`, chave igual a `NEXORA_API_KEY`, modelo `nexora-1`.

> O gateway encaminha `nexora-1` para `CLOUD_API_URL` (um backend
> OpenAI-compatible: vLLM, llama.cpp em outro servidor, Hugging Face Router,
> OpenRouter, Azure AI Foundry etc.). Ele não hospeda os pesos do modelo por si
> só; o backend configurado precisa estar no ar.

### Cloudflare Workers AI (modelo na própria Cloudflare)

O gateway já suporta rodar o modelo no Workers AI: `server/wrangler.toml` tem

```toml
[ai]
binding = "AI"
```

Com isso, se `CLOUD_API_URL`/`CLOUD_API_KEY` não estiverem configurados, o Worker
chama `env.AI.run(...)` - sem GPU e sem servidor de inferência próprio.

- **Modelo padrão**: `@cf/meta/llama-3.1-8b-instruct`.
- Para usar outro modelo do catálogo da Cloudflare, defina
  `NEXORA_UPSTREAM_MODEL` (ex.: `@cf/meta/llama-3.3-70b-instruct-fp8-fast`).
- O alias público continua sendo `nexora-1`; o modelo real aparece na resposta
  (`nexora.upstream_model`).
- `GET /api/health` mostra `engines.workersAi`.

**Secrets necessários para o deploy** (`Deploy NEXORA CORE`):

| Secret | Para quê |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Token com permissão de editar Workers (e Workers AI) |
| `CLOUDFLARE_ACCOUNT_ID` | Conta Cloudflare (já configurado neste repo) |
| `NEXORA_API_KEY` | Chave que o app envia no `Authorization: Bearer` |

Com Workers AI não é preciso `CLOUD_API_URL`, `CLOUD_API_KEY` nem `CLOUD_MODEL`.

Variáveis opcionais do Worker:

| Variável | Função |
| --- | --- |
| `ALLOWED_ORIGINS` | Origens permitidas no CORS, separadas por vírgula (vazio = `*`) |
| `RATE_LIMIT` | Requisições por minuto por IP (padrão 30) |
| `DB` (binding D1) | Liga o rate limit; sem o binding não há limite |

No app: Configurações → IA → **NEXORA (próprio)** com
`https://nexora-core.<seu-subdominio>.workers.dev/v1`, a mesma `NEXORA_API_KEY`
e o modelo `nexora-1`.

> O Workers AI roda modelos da Cloudflare - o `nexora-1` é um alias de
> roteamento, não um modelo treinado pela NEXORA. Disponibilidade, limites e
> preço seguem o plano da sua conta Cloudflare.

### Deploy pelo GitHub Actions (Cloudflare)

Configure em **Settings → Secrets and variables → Actions** do repositório:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `NEXORA_API_KEY`
- `NEXORA_UPSTREAM_MODEL` (opcional)
- `CLOUD_API_URL`
- `CLOUD_API_KEY`
- `CLOUD_MODEL`

Depois rode o workflow **Deploy NEXORA CORE** em Actions. A URL publicada
(`https://nexora-core.<seu-subdominio>.workers.dev`) é o endpoint do provedor:
no app use `https://nexora-core.<seu-subdominio>.workers.dev/v1`, a mesma
`NEXORA_API_KEY` e o modelo `nexora-1`.

## Autonomia e missões

Arquivos: `src/runtime/autonomy.ts` (configuração persistida em
`nexora.autonomy.v1`) e `src/runtime/MissionRunner.ts` (loop autônomo testável).

- A missão alterna entre a IA (provedor configurado) e o terminal Linux
  embutido: a IA propõe um comando, o terminal executa de verdade, a saída volta
  para o próximo passo até `DONE`/`FINAL:` ou o limite de passos.
- `terminal`, `githubRead`, `githubWrite` e `maxSteps` controlam o que pode
  acontecer sem confirmação. O envio de commits continua sendo uma ação
  explícita no painel do Terminal.
- Comandos destrutivos são bloqueados mesmo com autonomia total
  (`isBlockedCommand`) e há testes em `tests/mission-runner.test.ts`.
- O token do GitHub fica em Configurações → IA (`AiSettings.githubToken`) e é
  usado para importar repositórios, enviar commits e abrir Pull Requests.
- Depois do commit a NEXORA abre um PR (branch → base) e registra a URL. Nunca
  faz push direto na branch principal.
- Verificação de testes/build pode rodar em um **NEXORA Dev Core** remoto
  (`agent/src/serve.ts`) com toolchain real; a VM embutida é BusyBox.
- Cada repositório guarda uma memória curta (`src/runtime/repoMemory.ts`) e as
  ações ficam em um log de auditoria local (`src/runtime/auditLog.ts`).

## OpenCode (agente)

Além dos provedores de modelo, o app pode conversar com um **agente** rodando no
servidor do OpenCode (seu fork). Contrato V2 usado por `src/ai/OpenCodeEngine.ts`:

| Passo | Rota |
| --- | --- |
| Abrir/reusar sessão por conversa | `POST /api/session` |
| (Opcional) trocar modelo | `POST /api/session/{id}/model` `{ model: { providerID, id } }` |
| Enviar mensagem | `POST /api/session/{id}/prompt` `{ text }` |
| Acompanhar execução | `GET /api/session/{id}/message` (polling ~1,2 s) |
| Permissões pendentes | `GET /api/session/{id}/permission` + `POST .../{requestID}/reply` `{ decision }` |
| Ler resposta | `GET /api/session/{id}/message` (mensagens `assistant` após o prompt) |

- Configuração em **Configurações → IA → OpenCode (agente)**: URL do servidor
  (padrão `http://127.0.0.1:4096`), token opcional (enviado como `Bearer`; em
  localhost não é obrigatório), diretório do projeto e modelo `providerID/modelID`.
- A resposta é o texto das mensagens `assistant` geradas depois do prompt. Se a
  sessão terminar com `idle` de `outcome: failed`, o erro real é mostrado - nunca
  uma resposta inventada.
- Cada conversa usa uma sessão própria (chave pelo id da conversa); o histórico
  recente só é enviado na primeira mensagem, porque a sessão já guarda o resto.
- O servidor precisa estar rodando e acessível: `127.0.0.1` no celular ou HTTPS
  na VPS/PC. Não exponha sem autenticação.
- O app acompanha a execução por polling (o `CapacitorHttp` do Android não faz
  streaming SSE) e emite ferramentas/texto em tempo real no chat.
- Permissões pedidas pelo agente aparecem no chat com **Aprovar uma vez /
  Sempre / Rejeitar**; sem decisão do usuário, a solicitação fica pendente e o
  tempo limite encerra com uma mensagem clara.
- O terminal do app e o do OpenCode são ambientes diferentes: o agente do
  OpenCode trabalha no diretório do servidor, não na VM Linux embutida.

## Executor das missões: Linux VM ou Dev Core

No painel da missão (Terminal) dá para escolher o executor:

- **Linux VM (embutido)** - sandbox BusyBox, leve, sem toolchain.
- **Dev Core** - servidor `agent/src/serve.ts` na VPS/PC, com Node, git e testes
  reais. O app usa `DEV_MISSION_POLICY` (allowlist ampla de desenvolvimento,
  mantendo bloqueios destrutivos) e o workspace remoto (`/fs/list`, `/fs/read`,
  `/fs/write`), então comandos e arquivos ficam no mesmo lugar.

Sem a URL do Dev Core configurada, a opção fica desabilitada.

## Delegação de tarefas ao OpenCode

No modo Code existe o botão **Delegar OpenCode**. Com ele, o plano da equipe pode
incluir tarefas com o papel `opencode`: a tarefa é enviada ao agente do OpenCode
(provedor configurado) e o resultado volta para a sessão. A delegação só é usada
quando o provedor OpenCode está disponível; sem ele, a equipe segue sozinha.
O agente do OpenCode executa no workspace dele - o resultado é registrado como
resumo, sem fingir que os arquivos locais mudaram.
