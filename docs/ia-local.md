# IA local por plataforma — caminhos, decisão e spike

Como rodar o modelo **na máquina do usuário** (sem nuvem) em cada sistema,
tudo sobre o mesmo Contrato LocalAI v1.0.0 (ver
`native/android/LocalAIPlugin.kt` e `src/ai/localAiContract.ts`):

- llama.cpp em `http://127.0.0.1:9931`: `GET /health`, `GET /v1/models`,
  `POST /v1/chat/completions` com `chat_template_kwargs.enable_thinking=false`.
- Ollama em `http://127.0.0.1:11434`: API própria + compatível OpenAI em
  `/v1/models` e `/v1/chat/completions`.
- No app, o caminho "Meu servidor" (provedor `custom`) aceita colar a raiz,
  `/v1` ou o endpoint completo — `normalizeChatCompletionsUrl`
  (`src/ai/localServer.ts`) completa. O botão **Testar conexão** sonda
  `/v1/models` e lista os modelos que o servidor realmente tem.

## Passo a passo curto por plataforma

### Windows / macOS / Linux (jeito mais fácil: Ollama)

1. Instale o Ollama (site oficial; no Linux, o script de instalação oficial).
2. Baixe um modelo pequeno: `ollama pull llama3.2:1b` (ou `qwen2.5:0.5b`).
3. Abra o NEXORA → Configurações → **Meu servidor** → URL
   `http://127.0.0.1:11434/v1` → **Testar conexão** (deve listar o modelo)
   → Salvar → Salvar → escolha o modelo na lista.
4. Para outro aparelho da casa usar esse servidor, inicie o Ollama escutando
   na rede (`OLLAMA_HOST=0.0.0.0:11434`) e ajuste a URL para o IP do PC;
   no navegador, CORS pode exigir `OLLAMA_ORIGINS=*`. Só na rede confiável.

### Windows / macOS / Linux (jeito llama.cpp, porta 9931 do contrato)

1. Obtenha o `llama-server` (release/build do llama.cpp para o seu sistema)
   e um modelo GGUF no tamanho da sua RAM (tabela NCS abaixo).
2. Rode, por exemplo:
   `llama-server -m modelo.gguf --host 127.0.0.1 --port 9931`
   (troque para `--host 0.0.0.0` só se outro aparelho da LAN for usar —
   rede confiável, nunca exponha direto para a internet).
3. NEXORA → **Meu servidor** → URL `http://127.0.0.1:9931` (ou o IP da LAN)
   → **Testar conexão** → Salvar.

### Electron (Windows/Mac/Linux): servidor lateral opcional embutido no lançamento

Sem empacotar binário/modelo (decisão abaixo), o Electron pode subir um
`llama-server` **que o usuário já instalou** junto com o app:

| Variável | Valor |
|---|---|
| `NEXORA_LLAMA_SERVER_BIN` | caminho do `llama-server` (`.exe` no Windows) |
| `NEXORA_LLAMA_MODEL` | caminho do arquivo `.gguf` |
| `NEXORA_LLAMA_ARGS` | args extras separados por espaço (ex.: `-c 4096`) |

O processo sobe em `127.0.0.1:9931` no `app.whenReady` e é encerrado no
`before-quit`. Sem as duas primeiras variáveis, nada muda. Limitações
conhecidas: args não aceitam aspas/espaços (split simples) e o stdout do
servidor é descartado (diagnóstico só pelo Testar conexão do app).

**Decisão sobre empacotar de vez**: não empacotar nesta sprint. Binário por
plataforma/arquitetura + modelo de 0,4–5 GB inflam a distribuição e misturam
licenças de modelos diferentes. O caminho natural depois é: binário em
`extraResources` por plataforma e **modelo baixado pelo usuário dentro do
app** (com a recomendação NCS da aba Ferramentas), como etapa própria.

### Android

Há três caminhos, do simples ao experimental:

1. **Celular como cliente (recomendado hoje)**: servidor Ollama/llama.cpp
   num PC da mesma rede Wi-Fi; no app, **Meu servidor** com
   `http://IP-DO-PC:11434/v1` (ou `:9931`) → Testar conexão → Salvar.
2. **Celular como servidor via Termux (experimental)**: instalar Termux,
   compilar o `llama-server` no próprio aparelho (documentação oficial de
   build do llama.cpp) e rodar com um GGUF pequeno em
   `--host 127.0.0.1 --port 9931`. O plugin `LocalAI` do app (modo Local no
   APK) e também o provedor custom apontam para esse endereço. Ressalvas:
   o Android pode matar o processo em background (bateria/uso), o build
   consome tempo/espaço, e modelos acima de ~1B tendem a travar em
   aparelhos de 2–3 GB.
3. **Inferência embutida no APK**: ainda não existe — é a spike abaixo.

### Web (navegador)

Sem plugin nativo, o modo Local do app não se aplica no navegador. O caminho
é **Meu servidor** apontando para o PC/servidor da LAN (atenção ao CORS do
navegador) ou um provedor com chave.

## NCS: qual modelo cabe no seu aparelho

A aba **Ferramentas** mostra a recomendação pela RAM estimada
(`src/compatibility/ModelRecommendation.ts`). Faixas (GGUF Q4_K_M):

| RAM | Modelo sugerido | Arquivo aprox. |
|---|---|---|
| até 2 GB | qwen2.5:0.5b-instruct | ~0,4 GB |
| 3–4 GB | llama3.2:1b | ~0,8 GB |
| 5–8 GB | qwen2.5:3b-instruct | ~2,0 GB |
| mais de 8 GB | llama3.1:8b-instruct | ~4,7 GB |

Ressalvas honestas: browsers limitam o `deviceMemory` reportado (8 GB no
Chrome), então PC parrudo pode cair na faixa intermediária; e o
`CompatibilityEngine` ainda recebe `freeStorageGB = null` (o navegador não
expõe espaço livre real) — a linha de armazenamento segue "desconhecido"
até um plugin nativo de dispositivo entrar.

## Spike Android: inferência embutida (decisão registrada)

Opções para rodar o modelo **dentro do APK**, comparadas em 24/12/2026:

| Opção | Impacto no APK | Modelo | Esforço | Riscos |
|---|---|---|---|---|
| **llama.cpp via JNI** (doc oficial `examples/llama.android`, NDK `arm64-v8a`) | Baixo-médio (libs por ABI; modelo fora do APK) | GGUF qualquer, mesmo formato do servidor atual | Alto: NDK/CMake, contexto/tokenizer, ciclo de vida | Jank/térmico em aparelhos fracos; manutenção do glue code |
| **MediaPipe LLM Inference** (guia oficial Android) | Médio (lib + delegate) | Formato `.task` de modelos específicos | Médio: API pronta | Há sinalização de modo manutenção em favor do LiteRT-LM; menos flexível (template/modelos) |
| **MLC LLM** (engine compilada por modelo) | Médio/alto (lib por modelo/arquitetura) | Engine pré-compilada por modelo | Alto | Build por modelo/dispositivo, toolchain pesada |

**Recomendação**: spike com **llama.cpp/JNI**, com tempo fechado — exemplo
oficial `llama.android` em `arm64-v8a`, um GGUF 0.5B/1B carregado de arquivo
no armazenamento (fora do APK), plugin `LocalAI` trocando o cliente HTTP
pela inferência JNI mantendo o contrato JS. Medir tokens/s, tempo até a
primeira resposta e uso de RAM num aparelho de 2–3 GB e num de 6–8 GB.
Go/no-go sai desses números; MediaPipe/LiteRT só entra se o JNI falhar.

## Segurança

- Servidor local/LAN só em rede confiável: Ollama e llama.cpp não têm
  autenticação por padrão e o provedor "Meu servidor" do app ainda não
  envia chave de API — não exponha a porta para a internet nem use
  `--api-key` esperando que o app mande a chave (hoje não manda).
- Modelos são baixados de fontes do usuário; verifique a origem/licença de
  cada GGUF antes de distribuir ou usar em produção.

## Testes

- Automático (Sprint 5): `probeLocalServer` e a geração via provedor custom
  contra um servidor OpenAI-compatible falso em Node (raiz, `/v1` e endpoint
  completo) + faixas da recomendação NCS.
- Manual pendente: Ollama real no PC × app no celular (mesma Wi-Fi),
  llama-server real na porta 9931, e o smoke test em `publicacao.md`.
