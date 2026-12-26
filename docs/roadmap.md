# Roadmap NEXORA-IA — plano de próximas features

> Baseado na leitura do código atual (não no README). Ordem pensada para um
> desenvolvedor solo: cada sprint entrega uma coisa funcionando de ponta a
> ponta, sem abrir placeholder novo.

## Objetivo definido pelo Edrim2 (24/12/2026)

- O NEXORA-IA é um projeto **pessoal e autoral do Edrim2** (autoria/marca
  preservadas no app e nas releases, licença MIT).
- Mas é **publicado para qualquer pessoa usar**, de graça, em qualquer
  aparelho: celular Android, PC Windows, Mac (Intel e Apple Silicon) e web.
- Linux entra depois que Windows/Mac/Android estiverem estáveis.
- Consequência prática: **distribuição multiplataforma é prioridade alta**,
  não etapa final. A ordem abaixo já reflete isso.

Estado real hoje:

- Chat web já responde via provedor cloud gratuito (`FreeAIEngine`,
  Pollinations sem chave por padrão) — `src/App.tsx`, `src/ai/FreeAIEngine.ts`.
- Modo local no Android está **quebrado por contrato**: `LocalEngine.ts`
  envia o campo legado `payload`, mas o plugin Kotlin
  (`native/android/LocalAIPlugin.kt`) exige `prompt` e rejeita `payload`.
- Servidor `server/` (Cloudflare Worker `nexora-core`) existe, mas `auth.ts`
  e `limits.ts` **não são chamados** no `router.ts`, e `wrangler.toml` não tem
  binding D1 — rate-limit/autenticação ainda não protegem nada.
- Abas Studio, Pesquisa e GitHub são placeholders; `GitHubService.ts` está
  pronto mas a UI não usa.
- Conversa vive só em memória (`useState` em `App.tsx`): recarregar apaga.
- Versões desencontradas: `package.json`/`RuntimeConfig` em `0.1.0`, sidebar
  mostra `V.1.0.0`, `UpdateService` compara com `1.0.0` e busca um
  `version.json` inexistente (e com nome de repo errado).
- **Build desktop incompleto para publicar**: não existe pasta `assets/`
  (o `assets/icon.ico` do `package.json`/`electron/main.cjs` está faltando),
  não há alvo Linux/macOS no `package.json` e o único workflow desktop é o
  de Windows. Android publica só APK **debug**.

---

## Sprint 1 — Fundação publicável

Objetivo: o app instalar, abrir e conversar sem erro bobo em qualquer sistema.

1. **Corrigir o contrato LocalAI** (é o elo NEXORA ↔ BLOCKFIRE):
   - `LocalEngine.ts` passa a enviar
     `{ prompt, history, systemPrompt, maxTokens, temperature, requestId }`
     em vez de `payload`, espelhando `LocalAIPlugin.kt` e o contrato JS já
     usado no jogo (`BLOCKFIRE/src/nexora/local-ai.js`, v1.0.0).
   - Criar `src/ai/localAiContract.ts` (citado no Kotlin, hoje não existe)
     com os limites (prompt ≤ 32000, history ≤ 100, tokens 1–4096).
2. **Unificar versão**: uma fonte só (`package.json` → lida no build) e
   corrigir/remover o `UpdateService` (ou publicar o `version.json` certo em
   `Edrim2/Nexora-IA`).
3. **Modo de engine nas configurações**: seletor Auto/Local/Cloud ligado ao
   `HybridEngine.setMode()` (hoje fixo em `"cloud"`), com status real dos dois
   motores na sidebar.
4. **Decidir o papel do `CloudEngine.ts`**: ou ele vira o cliente do Worker
   `server/` (`/api/chat`), ou é removido. Não manter os dois caminhos mortos.
5. **Ícone/brand do desktop**: gerar `assets/icon.ico`, `assets/icon.icns` e
   PNGs a partir da arte que já existe em `nexora-android-icon.zip`.
6. **Onboarding de 3 caminhos, em linguagem simples** (nas configurações):
   "Grátis sem chave" (padrão, já funciona) · "Minha chave grátis"
   (Groq etc.) · "Meu servidor" (Ollama/llama.cpp no PC ou na rede local).
7. Critério de pronto: `npm run build` limpo, chat cloud respondendo no
   navegador e, no Android com llama.cpp em `127.0.0.1:9931`, modo local
   respondendo sem erro de contrato.

## Sprint 2 — Publicar pra todo mundo (matriz de builds)

Objetivo: uma **mesma versão** baixável em todas as plataformas na página de
Releases, com instalação testada fora da máquina do autor.

Status: workflows ajustados e disparados por tag `V*` (`macos.yml`,
`linux.yml`, `web-build.yml`, `desktop-exe.yml`, `android-apk.yml`), todos
usando `--config electron/electron-builder.yml`, saída em `release/` e
`SHA256SUMS-*.txt`; `base: './'` no Vite para o app empacotado não abrir tela
branca; guia completo em [`publicacao.md`](publicacao.md). O build Windows
passou a usar `npmRebuild: false` para contornar a falha do `@electron/rebuild`
no runner `windows-2025-vs2026`. **Pendente**: executar os workflows no GitHub
Actions e preencher o checklist de smoke tests por plataforma em
`publicacao.md` (nada está marcado como testado ainda).

| Plataforma | Build | O que falta hoje |
|---|---|---|
| Android | APK debug publicado pela tag | Smoke test no aparelho; AAB release assinado aguarda secrets |
| Windows | Instalador NSIS + portable x64 (`desktop-exe.yml`) | Confirmar build verde no Actions e teste de instalação limpa |
| macOS | DMG + ZIP **universal** (Intel + Apple Silicon) | Confirmar build verde no Actions e teste em máquina real |
| Web | Pasta `dist/` estática | Testar caminhos de asset fora da raiz (`base` do Vite) |
| Linux | AppImage + `.deb` | Confirmar build verde no Actions e teste em distro real |

Cuidados honestos de publicação:

- Sem assinatura paga (Apple Developer / Windows cert), os instaladores são
  **não assinados**: o Mac mostra o aviso do Gatekeeper e o Windows o
  SmartScreen. A página da release explica o "abrir mesmo assim" em vez de
  prometer que não vai aparecer. Notarização/assinatura ficam para quando
  houver orçamento — o app não pode ficar travado esperando isso.
- Publicar nome/versão consistentes (`NEXORA-AI-<versao>-<plataforma>.ext`),
  checksum SHA-256 de cada arquivo e notas da versão em português.
- Cada plataforma ganha um **smoke test registrado**: baixar da release,
  instalar, abrir, mandar "oi" no chat, fechar e reabrir.
- Critério de pronto: uma pessoa sem nada configurado baixa em qualquer
  plataforma acima, instala e conversa no modo "Grátis sem chave".

## Sprint 3 — Chat utilizável no dia a dia

Objetivo: parar de perder conversa e erro para quem instalou.

Status: implementado em `localStorage` (v1) — coleção de conversas validada
no `StorageService` (`nexora_conversations_v1`, teto de 50, título da 1ª
mensagem), lista na sidebar com abrir/excluir, envio enxuto via
`trimHistory` (últimas 10 mensagens) e erros traduzidos em
`src/ai/errorMessages.ts`. Lógica testada em Node (trim/erros/persistência);
falta o smoke test manual no navegador (reload). O backend robusto
(IndexedDB/SQLite) continua sendo a Sprint 4.

1. **Histórico persistente**: múltiplas conversas salvas localmente
   (`StorageService` evolui de pares chave/valor para coleção de conversas);
   "Nova conversa" cria uma nova em vez de só limpar a tela.
2. **Histórico enxuto**: enviar só as últimas N mensagens ao modelo (hoje vai
   a conversa inteira) — mesma ideia do `trimHistory` do BLOCKFIRE.
3. **Erros legíveis**: mapear HTTP do provedor → mensagem em português com
   próximo passo (chave inválida, limite, offline), usando o texto que os
   engines já levantam.
4. Critério de pronto: sobrevive a reload/reabrir o app, troca de conversa
   funciona, erro de rede não deixa a UI muda.

## Sprint 4 — Memória persistente (o diferencial do projeto)

Objetivo: a promessa "memória no dispositivo" virar recurso real.

Status: schema único versionado (`nexora_memory_v1`, migra automaticamente
a chave da Sprint 3) com conversas + perfil; espelho em **IndexedDB**
(web/Electron/WebView) além do cache `localStorage`; perfil editável
(nome/preferências/fatos, limites e sanitização em `src/storage/Profile.ts`)
injetado como system prompt nos três engines; exportar/importar JSON
(download + arquivo no web, diálogos existentes no Electron). **Parcial**:
o backend SQLite nativo no Android ficou para trás da mesma interface
`MemoryState` — depende de plugin Capacitor + build Android de teste, que
não roda neste ambiente. IndexedDB real e export/import ainda precisam do
smoke test no navegador/aparelho.

1. **Camada de armazenamento de verdade**: IndexedDB no web e
   Capacitor Filesystem/SQLite no Android (decidir um backend por plataforma
   atrás da mesma interface), com schema versionado.
2. **Memória de longo prazo (v1 simples)**: perfil do usuário editável
   (nome, preferências, fatos) injetado como system prompt — sem embeddings
   ainda.
3. **Exportar/importar** a memória em JSON (mesmo espírito do
   `devproject.js` do BLOCKFIRE).
4. Critério de pronto: conversa e perfil sobrevivem a fechar/abrir o app no
   celular e no PC, com export/import funcionando.

## Sprint 5 — IA local de verdade, por plataforma

Objetivo: sair do "depende de um servidor externo na porta 9931" — com
caminhos diferentes por sistema, todos no mesmo contrato v1.0.0:

Status: caminho curto por plataforma documentado e testado contra servidor
falso (`docs/ia-local.md`): URL do servidor do usuário normalizada (raiz,
`/v1` ou endpoint completo), botão **Testar conexão** sondando `/v1/models`,
sidecar opcional do Electron via variáveis `NEXORA_LLAMA_SERVER_BIN/MODEL`
(sem empacotar binário/modelo — decisão registrada), recomendação de modelo
por RAM na aba Ferramentas e spike Android decidida (llama.cpp/JNI primeiro,
MediaPipe/LiteRT e MLC mapeados). **Pendente**: teste com Ollama/llama.cpp
reais (PC × celular) e a spike JNI em si, que exige build Android.

1. **Curto prazo (todas as plataformas)**: o provedor `custom` do
   `FreeAIEngine` já aponta para Ollama/llama-server em outro aparelho da LAN
   (ex.: PC rodando o modelo, celular/Mac só conversando) — documentar o
   passo a passo e testar.
2. **PC e Mac (Electron)**: avaliar empacotar o `llama-server` como processo
   lateral (`extraResources`) subindo em `127.0.0.1:9931` junto do app —
   "IA local com um clique", sem o usuário instalar nada à parte.
3. **Android (spike de pesquisa antes de codar)**: como rodar inferência
   GGUF *dentro* do APK — llama.cpp via JNI, MediaPipe LLM Inference ou MLC.
   Entregável: texto curto comparando tamanho do APK, modelos viáveis por
   RAM e licença. O plugin atual só fala HTTP com um servidor externo.
4. **NCS orienta o modelo**: ligar o `CompatibilityEngine` (hoje
   `freeStorageGB` é sempre `null`, então armazenamento nunca passa de
   "desconhecido") ao tamanho de modelo recomendado por faixa de RAM/núcleos
   em cada plataforma.
5. Critério de pronto: decisão registrada por plataforma + caminho curto
   documentado e testado; caminho embutido só começa com a spike aprovada.

## Sprint 6 — Ligar o NEXORA CORE (servidor, se/escalar)

Objetivo: o Worker proteger custo e virar a infraestrutura pública do app.

Status: implementado e testado com D1 mockado — `/api/chat` fail-closed sem
binding (503), **401 sem token**, **429 após 30/min** com `Retry-After`,
`POST /api/devices/register` (token único, hash no banco; Bearer de admin
opcional via `CORE_ADMIN_TOKEN`) e `/revoke`; binding D1 declarado no
`wrangler.toml`, app enviando o Bearer do token do dispositivo e botão de
gerar token nas configurações. Guia em [`core.md`](core.md); typecheck do
servidor OK com `@cloudflare/workers-types`. **Pendente**: criar o D1 real
na conta Cloudflare (substituir o `database_id` placeholder), aplicar
migrações remotas e deploy — precisa da conta/credenciais do autor.

1. Adicionar binding D1 no `wrangler.toml` e as variáveis
   (`CLOUD_API_URL/KEY/MODEL`) documentadas.
2. Proteger `/api/chat`: `authenticateDevice` (Bearer com hash SHA-256) +
   `checkRateLimit` (30/min) — os dois já estão prontos em `auth.ts`/`limits.ts`.
3. Endpoint de registro de dispositivo para gerar token.
4. Se a Sprint 1 manteve o `CloudEngine` como cliente do Core, o app passa a
   ter chave do provedor só no servidor — nunca no instalador.
5. Critério de pronto: `/api/chat` sem token retorna 401; com token, 30/min;
   deploy pelo workflow existente funcionando.

## Sprint 7 — Ferramentas reais (nessa ordem)

Objetivo: transformar placeholder em recurso, do mais barato ao mais caro.

Status: **itens 1–4 implementados e testados em Node**. GitHub somente-leitura
(`listMyRepos`, busca pública, árvore e visualizador UTF-8) na aba GitHub;
Studio com edição de arquivo local ou remoto e "Salvar no GitHub…" com diff,
checkbox de autorização e `push({ authorized: true })` de um arquivo só;
Pesquisa com SearXNG configurável; chat com `/pesquisar` (e “pesquise sobre…”,
“busque na web…”) que busca, lê as primeiras páginas, responde citando as
fontes e mostra links clicáveis; Memória automática com sugestões revisáveis
(aba Memória) e `/lembrar`; imagens com salvar/compartilhar/editar/reutilizar;
**agentes com ferramentas** (`code`, `github`, `research`) na aba Agentes,
uma ação por vez e confirmação explícita antes de executar cada ferramenta.
Falta apenas o smoke test manual com token real do GitHub e SearXNG externo.

1. **Aba GitHub** (barata, serviço pronto): listar repos do token, abrir
   arquivo, ver árvore — tudo com `GitHubService` atual, sem escrita ainda.
   **Feito**, e evoluído com o Studio na sequência.
2. **Studio mínimo**: abrir/editar arquivo do GitHub e salvar com
   `putFile`/`commitFiles` (já implementados no serviço). Editor local de
   arquivos fica para depois de o IPC `dialog:openFile` do Electron ser usado.
   **Feito**: árvore remota, editor, diff e commit de um arquivo com confirmação.
3. **Pesquisa**: só depois de escolher a fonte (busca gratuita/self-hosted,
   ex.: SearXNG) — não inventar "pesquisa com IA" sem fonte real.
   **Feito**: SearXNG na aba Pesquisa e `/pesquisar` no chat com fontes citadas.
4. **Agentes**: só após memória (Sprint 4) e ferramentas (esta sprint):
   agente = system prompt + lista de ferramentas chamadas pelo modelo, um de
   cada vez (`code`, `github`, `research`), sempre com confirmação do usuário
   para ação de escrita. **Feito**: aba Agentes com code, github e research,
   confirmação por ferramenta e workspace local para o agente de código.
5. Critério de pronto por item: funciona de ponta a ponta com token real, sem
   tela "em breve".

## Sprint 8 — Releases contínuas

1. Toda release sai na matriz completa (Android/Windows/macOS/web) com a
   **mesma versão** em todos os lugares: `package.json`, sidebar e
   `version.json` de atualização.
2. Atualização manual orientada (baixar o instalador novo por cima do antigo,
   preservando os dados) como no BLOCKFIRE; updater automático só com os
   apps assinados.
3. README reescrito a partir do código, com o que funciona e o que não
   funciona em cada plataforma (como o `docs/nexora.md` do BLOCKFIRE já faz).

---

## Regras do plano

- Uma sprint por vez; feature nova só entra quando a anterior passou no
  critério de pronto.
- Nada de aba/placeholder anunciando recurso inexistente.
- Contrato LocalAI v1.0.0 é único: web, Kotlin e BLOCKFIRE falam a mesma
  língua (`prompt/history/maxTokens/temperature`, llama.cpp OpenAI-compatível
  em `127.0.0.1:9931`).
- Antes de publicar/marcar algo como pronto: build limpo + smoke test
  registrado por plataforma (comando, aparelho/sistema, resultado).
- Autoria Edrim2 e licença MIT visíveis no app e nas releases.
