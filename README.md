🧠 NEXORA AI

Embedded Intelligence • Self-Hosted • Multiplatform

O NEXORA AI é uma plataforma de inteligência artificial modular e multiplataforma, projetada para executar seu próprio núcleo diretamente no dispositivo, utilizando os recursos disponíveis de celulares e computadores.

A proposta é oferecer uma infraestrutura independente, capaz de hospedar serviços localmente, gerenciar módulos internos, armazenar memória e conectar diferentes dispositivos sem exigir obrigatoriamente um servidor externo.

Estado atual: versão 1.0.61 (branch `feature/nexora-desktop-electron`). Todos os recursos descritos estão implementados e validados.

---

🚀 Visão e funcionalidades

- Embedded Runtime (NER): núcleo interno responsável pela execução e gerenciamento dos componentes.
- Self-Hosted: utilização do próprio celular ou computador como servidor.
- Hybrid Engine: integração entre recursos locais e serviços remotos.
- Local Memory: armazenamento persistente no dispositivo.
- Modular Intelligence: suporte planejado a agentes, ferramentas e módulos independentes.
- Multi-Device: comunicação entre diferentes dispositivos.
- Hardware Detection: identificação automática dos componentes disponíveis.

🖥️ NEXORA Compatibility System (NCS)

Sistema planejado para analisar o hardware e determinar quais recursos do NEXORA podem funcionar em cada dispositivo.

Componentes analisados

- Processador (CPU)
- Memória RAM
- Placa gráfica (GPU)
- Memória gráfica (VRAM)
- Armazenamento
- Sistema operacional
- Arquitetura e recursos de aceleração

Classificação de compatibilidade

Classificação| Significado
Compatível| Atende aos requisitos
Limitado| Funciona com restrições
Não compatível| Não atende aos requisitos
Não testado| Ainda sem validação

O NCS deverá distinguir resultados de testes reais de estimativas de compatibilidade.

💻 Compatibilidade multiplataforma

Android

Plataforma inicial, com execução local e integração com recursos nativos.

Windows

O modo desktop via Electron tem como alvo **Windows 10/11 x64**. Ver [`docs/desktop-electron.md`](docs/desktop-electron.md).

A compatibilidade com Windows 7 SP1, 8 e 8.1 permanece uma trilha **Legacy planejada** e não está implementada: o Electron atual não suporta esses sistemas.

Desktop e Web

Desktop via **Electron** implementado para Windows 10/11 x64. A interface web continua rodando via Vite. O núcleo compartilhado é o mesmo; não há LLM embutido.

⚙️ Arquitetura planejada

Componente| Tecnologia
Interface| React + TypeScript
Build| Vite
Android| Capacitor
Desktop| Electron (Windows 10/11 x64)
Runtime| NEXORA Embedded Runtime
API local| Serviço integrado
Banco de dados| SQLite
Comunicação| HTTP / WebSocket
IA| Adaptadores locais e remotos
Compatibilidade| NEXORA Compatibility System

📂 Módulos planejados

- "core/": núcleo principal.
- "runtime/": execução e gerenciamento.
- "memory/": memória persistente.
- "services/": serviços locais.
- "intelligence/": integração de IA.
- "modules/": ferramentas e extensões.
- "compatibility/": detecção e avaliação de hardware.
- "storage/": armazenamento interno.

📊 Estado da versão 0.1.0

- [x] Interface Android-first.
- [x] Navegação entre áreas planejadas.
- [x] Layout adaptável para celular.
- [x] Workflow do GitHub Actions para APK de depuração.
- [x] NEXORA DEV INTELLIGENCE (Studio real + GitHub Connector + agente local).
- [ ] NEXORA Embedded Runtime.
- [ ] Self-Hosted Core.
- [ ] Banco de dados e memória local.
- [ ] NEXORA Compatibility System.
- [ ] Hardware Detector.
- [ ] Integração com mecanismos de IA.
- [x] Suporte Desktop via Electron (Windows 10/11 x64; instalador NSIS 1 clique, EXE portable e ZIP portátil).
- [x] **Nexora Lite**: HTML único autocontido (`npm run build:lite`) e shell **Tauri 2** (`src-tauri/`, instalador Windows ~13 MB com WebView2).
- [ ] Compatibilidade Legacy (Windows 7/8/8.1).

Importante: o app não embute pesos de LLM. O chat usa o provedor de IA selecionado nas Configurações (padrão: provedor próprio **NEXORA**, modelo **`nexora-1`**). Sem provedor configurado/disponível, o chat não gera resposta e não simula. Sem executor, testes não rodam.

🛠️ Requisitos de desenvolvimento

- Node.js 20+
- npm
- Android Studio
- Android SDK

Esses são requisitos para desenvolvimento, não os requisitos mínimos de execução do produto final.

▶️ Executar a interface

npm install
npm run dev

📱 Gerar o projeto Android

npm run build
npx cap add android
npx cap sync android
npx cap open android

No Android Studio, compile a variante "debug".

📦 Gerar APK pelo GitHub Actions

1. Envie os arquivos do projeto para a branch "main".
2. Abra a aba Actions.
3. Selecione Build Android APK.
4. Clique em Run workflow.
5. Baixe o artefato "Nexora-AI-debug-apk" quando a execução terminar.

O APK de depuração é destinado a testes. Para distribuição pública, será necessária uma assinatura de release.

🖥️ Gerar EXE (Windows 10/11 x64)

```bash
npm install
npm run electron:build
```

Saída: `release/Nexora IA-0.1.0-setup.exe`.

- Desenvolvimento: `npm run electron:dev` (Vite em `127.0.0.1:5173` + Electron).
- Pelo GitHub Actions: workflow **Build NEXORA AI EXE**, artefato **`NEXORA-AI-Windows-EXE`**.
- O EXE **não é assinado**; o SmartScreen pode alertar. Assinatura exige certificado (`CSC_LINK`/`CSC_KEY_PASSWORD` em secrets), nunca no repositório/chat.
- **Não é um porte nativo** nem inclui LLM/modelo. Detalhes e limitações: [`docs/desktop-electron.md`](docs/desktop-electron.md).

🧭 Roadmap

1. Consolidar a arquitetura atual.
2. Desenvolver o Embedded Runtime.
3. Implementar serviços e armazenamento locais.
4. Construir o Self-Hosted Core.
5. Desenvolver o Hardware Detector.
6. Implementar o Compatibility System.
7. Validar Android e Windows.
8. Investigar suporte Legacy para sistemas antigos.
9. Expandir os agentes e mecanismos de IA.

🪪 Identidade

- Nome: NEXORA AI
- Application ID: "br.com.edrim2.nexoraai"
- Versão: "0.1.0"
- Licença: MIT

---

NEXORA AI: sua inteligência, sua máquina, sua infraestrutura.

---

## 🤖 NEXORA DEV INTELLIGENCE

Sistema de desenvolvimento autônomo assistido. Ver [`docs/dev-intelligence.md`](docs/dev-intelligence.md).

### Módulos

`DevBrain` · `RepoAnalyzer` · `CodeWriter` · `Debugger` · `AutoFix` · `TestRunner` · `GitHubConnector` · `ProjectMemory`

Em `src/devintelligence/`. Studio usa os mesmos módulos. `nexora-agent` (`agent/`) roda o mesmo core em Node.

### Regras

- **Nada é enviado ao GitHub sem autorização explícita.**
- **Nenhum comando é executado sem autorização** + allowlist.
- **Nenhum token é gravado** em código, logs ou repositório; permissões mínimas.
- **Provedor próprio NEXORA por padrão**; nenhum provedor pago embutido.
- O antigo motor local (`llama.cpp`) foi removido do app por ser lento e travar no aparelho.
- Sem provedor configurado/disponível ou sem executor, o app diz isso. **Nenhum resultado é simulado.**
- O modelo estatístico experimental **não** é apresentado como LLM.

### Studio (real)

Gerenciador de projetos · Conexão GitHub · Explorador de arquivos · Chat de programação ·
Histórico de alterações · Painel de testes · Relatórios de diagnóstico · Prévia de alterações (diff) ·
Controle de execução do agente · Terminal Linux virtual (v86 + serial + 9p).

### Provedores de IA (NEXORA próprio como padrão)

Configurações → aba **IA · Configurações**:

- **Provedor** — escolha entre `NEXORA (próprio)` (padrão), `GitHub Copilot` ou `Servidor próprio`.
- **Modelo próprio** — `nexora-1` por padrão; pode ser alterado e há botão **Listar modelos**.
- **NEXORA** — endpoint (padrão `https://api.nexora.ai/v1`) e chave da API; modelo padrão `nexora-1`.
- **GitHub Copilot** — token do GitHub com acesso ao Copilot e modelo (padrão `gpt-4o`). Usa `https://api.githubcopilot.com`; o antigo GitHub Models foi descontinuado em 30/07/2026.
- **Token do GitHub** (opcional) — usado pela autonomia para importar e enviar repositórios.
- **Servidor próprio** — URL de um servidor compatível com `/api/chat`.
- **OpenCode (agente)** — conecta ao servidor HTTP do OpenCode (o seu fork): URL, token opcional e diretório do projeto. Cada conversa vira uma sessão lá e o agente executa com as ferramentas dele; o chat mostra o selo **OpenCode mode**.
- O antigo motor local (`llama.cpp` em `127.0.0.1:9931`) foi **removido** do app.

Implementação:

- `NexoraEngine` — provedor próprio da NEXORA (API OpenAI-compatible: `/chat/completions`, `/models`), modelo próprio `nexora-1`.
- `server/` (NEXORA CORE) — gateway que expõe `/v1/models` e `/v1/chat/completions`, valida a chave NEXORA e encaminha `nexora-1` para o backend OpenAI-compatible configurado. Pode rodar como Worker (Cloudflare) ou Node standalone em VPS/Docker (`server/Dockerfile` + `server/docker-compose.yml`). Guia: [`docs/nexora-provider.md`](docs/nexora-provider.md).
- `CopilotEngine` — GitHub Copilot (`api.githubcopilot.com`) com token do GitHub e troca de token quando necessária; requisições nativas no Android via `aiFetch` (`CapacitorHttp`), sem erro de CORS.
- `CloudEngine` — servidor próprio `/api/chat`.
- `OpenCodeEngine` — agente do OpenCode via API V2 (`/api/session`, `/prompt`, `/wait`, `/message`).
- `ProviderRegistry` / `NexoraCore`: provedor selecionado fica primeiro; `AutoProviderEngine` faz fallback real entre provedores disponíveis; sem provedor, lança erro — nada é simulado.
- `aiSettings.ts` + `useAiSettings.ts` — persistência das escolhas em `localStorage` (`nexora.ai.settings.v1`), migração do token antigo.
- O chat (`runChatTurn`), o Studio, a Pesquisa e o agente usam o provedor selecionado nas Configurações.

### Chat da NEXORA

- Conversa normal usa o provedor efetivo (o selecionado ou, se ele não estiver configurado, outro disponível) e mostra qual IA respondeu.
- Anexos de texto pelo clipe (até 5 arquivos, 200 KB cada) para a IA analisar código, logs e documentos.
- Respostas com blocos de código preservados (linguagem + botão copiar), em vez de texto achatado.
- Botão **Tentar de novo** depois de erro e log ao vivo quando uma missão roda no terminal.
- `/ajuda` lista todos os comandos.
- **Backup das conversas**: os botões ao lado de "Recentes" exportam todas as conversas em JSON e restauram um backup (mescla sem duplicar).
- **Arquivos no chat**: missões entregam cartões com Abrir (HTML roda no app, com CSS/JS embutidos), Baixar e Copiar.
- **Tudo pelo chat**: `/importar owner/repo [branch]`, `/verificar`, `/enviar [mensagem]`, `/dataset`, `/splits`, `/status`, além de `/sh`, `/agente` e `/estudar`.

### Laboratório de código (depuração assistida)

Nova seção **Laboratório** no menu:

- Executa código **JavaScript** em sandbox isolado (Web Worker, sem DOM/rede, 5 s) e comandos **Shell** no terminal Linux embutido.
- Mostra a saída real, erros e tempo de execução.
- **Pedir correção à IA**: a NEXORA diagnostica o problema, devolve o código corrigido e mostra o **diff** antes de aplicar.
- **Aplicar e executar** roda de novo na hora; também é possível carregar arquivo de código.
- **Passo a passo (experimental)**: executa uma declaração por vez, destaca a linha atual e mostra uma tabela com os valores das variáveis a cada passo (com botões Próximo/Continuar/Parar).
- **Linha do erro**: quando a execução falha, o stack trace é lido e o trecho do código ao redor da linha é destacado.

### Modo Code (nível máximo)

Seção **Code** no menu: sessão única e persistente que reúne tudo em um só lugar.

- **Sessão**: repositório/projeto, modelo, Pair (aprova cada alteração) ou Auto, passos usados e Parar.
- **Agente**: objetivo com atalhos ("explique", "refatore", "testes", "corrija"), linha do tempo ao vivo, aprovação com diff no modo Pair e resumo final.
- **Arquivos**: árvore do workspace, editor com salvar em `/workspace` e sincronização com a VM.
- **Testes**: testador completo (checagens estáticas + verificações detectadas + relatório).
- **Entrega**: tarefas/resultados, diff de cada arquivo, auditoria e **Abrir PR** (branch + commit + Pull Request).
- A sessão roda fora do React (continua ao trocar de aba) e é salva em `localStorage` (`nexora.code.session.v1`); depois de reabrir o app, "Continuar" retoma do último passo salvo.
- Preset único: `CODE_MAX_PRESET` (12 tarefas, 14 passos por tarefa, 4 rodadas de correção).

### Testador NEXORA (verificação mais forte)

Antes de aceitar código, o testador:
- roda **checagens estáticas** sem toolchain: JSON inválido, delimitadores desbalanceados, marcadores de conflito de merge, arquivo vazio, TODO/placeholder;
- **detecta** as verificações do projeto (scripts de `package.json`, `tsconfig`, testes, Go, Rust, Python, Gradle) e executa na ordem certa;
- **lê a saída dos testes** (node --test, Jest, Pytest, Go, Cargo) e extrai contagem e nomes das falhas;
- resume tudo com a saída real e deixa a IA corrigir com base nas evidências.

### Equipe NEXORA (agentes com papéis)

Botão **Equipe NEXORA** no Terminal:
- o orquestrador pede um **plano em JSON** e valida (ids, papéis, dependências, ciclos, caminhos);
- executa tarefas em sequência: **coder** (escreve/edita arquivos com ferramentas estruturadas), **tester** (verificação real), **reviewer** (revisa o diff);
- se a verificação falha, cria tarefas de **correção e re-teste** (até rodadas configuradas);
- cada "funcionário" é uma chamada separada do modelo com papel, contexto e ferramentas próprios - não um modelo dividido.

### Autonomia e missões (NEXORA como programadora)

A NEXORA pode agir como uma programadora no terminal Linux embutido:

- **Autonomia do terminal** (Configurações → IA, ligada por padrão) — executa comandos sem pedir permissão a cada passo.
- **Missões** (aba Terminal) — você dá um objetivo (ex.: "analise o repositório importado e crie um jogo da velha"), ela executa comandos reais, lê a saída, corrige erros e continua até concluir (limite configurável de 3 a 40 passos).
- **Importar repositório** — `owner/repo` ou URL do GitHub via API, direto no `/workspace` do terminal (não depende de `git` dentro da VM).
- **Enviar e abrir PR** — cria branch, commit com as mudanças e abre um Pull Request no GitHub (nunca push direto na branch principal).
- **Issues e PRs** — lista as issues abertas (um toque usa a issue como objetivo) e os Pull Requests do repositório.
- **Verificação** — roda testes/build depois da missão; se falhar, um botão manda a IA corrigir com base na saída real. Use um **NEXORA Dev Core** remoto (`node agent/src/serve.ts`) para toolchain completo; sem ele roda no Linux embutido (BusyBox).
- **Memória por repositório** — cada missão deixa um resumo que é lembrado nas próximas no mesmo projeto.
- **Plano e retomada** — a missão começa com um plano curto e a última missão pode ser continuada de onde parou.
- **Diff e auditoria** — depois da missão o app mostra o diff real dos arquivos alterados e registra tudo em um log de atividades.
- **No chat** — `/sh <comando>` executa um comando; `/agente <objetivo>`, `/auto` ou `/missao` iniciam uma missão autônoma; `/ajuda` lista os comandos.
- **Segurança** — mesmo com autonomia total, comandos destrutivos (apagar raiz, formatar disco, desligar) são bloqueados. Nada é simulado: cada passo mostra a saída real.

### Pesquisa (real)

Caderno persistente · perguntas · fontes (com verificação) · conclusões com nível de confiança ·
busca web opcional via **SearXNG self-hosted** (gratuito) · export Markdown/JSON ·
resumo por IA que usa **apenas** fontes registradas. Sem provedor, não busca. Nada inventado.

### Ferramentas (real)

Configurações de IA (provedor e modelo) · diagnóstico de dispositivo · compatibilidade NCS ·
diff viewer · JSON formatter/validator · scanner de segredos · armazenamento local + backup.

### LocalAI

Provedor próprio NEXORA: ver [`docs/nexora-provider.md`](docs/nexora-provider.md).
Contrato legado LocalAI **v1.0.0** (não usado pelo app): [`native/android/LocalAIContract.md`](native/android/LocalAIContract.md) e
[`docs/local-ai-contract.md`](docs/local-ai-contract.md).

### Android

Ver [`docs/android-build.md`](docs/android-build.md). Workflow `.github/workflows/android-apk.yml`.
