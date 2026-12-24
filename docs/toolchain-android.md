# Toolchain real no Android · decisão e protótipo

A NEXORA roda num WebView Capacitor. A VM Linux embutida (BusyBox) roda
comandos, mas **não tem npm, pip nem compilador**. Sem toolchain real, as
checagens automáticas da missão ficam limitadas. Abaixo, as três vias
investigadas e o que foi escolhido.

| Via | Funciona hoje? | Pré-requisito | Veredito |
| --- | --- | --- | --- |
| **Termux + PRoot Ubuntu + Dev Core** (`scripts/android-devcore-termux.sh`) | **Sim** | Termux, uma vez, sem root | **Escolhida**. O Dev Core já existe, já é auto-detectado pelo app em `127.0.0.1:9932`, e roda Node 24 (executa `.ts` direto) dentro de Ubuntu com `apt`, `g++`, `python3`, `npm`. |
| WebContainer / `vivari` (WASM no WebView) | Não | `SharedArrayBuffer` + `crossOriginIsolated` (COOP/COEP) | O WebView do Capacitor não serve esses headers por padrão; exigiria plugin nativo para interceptar respostas. `toolchainProbe.ts` detecta a capacidade e não finge que existe. |
| PRoot embutido no APK | Não (protótipo não feito) | binário PRoot + rootfs Ubuntu (~100 MB), W^X/exec em `app data` | Pesado, complicação de licença GPL e risco em Android 10+; não justifica o ganho agora. |

## Como ativar no celular (uma vez)
1. Instale o Termux em https://termux.dev.
2. Baixe `scripts/android-devcore-termux.sh` deste repositório e rode `bash android-devcore-termux.sh` **dentro do Termux**.
3. Deixe a janela aberta enquanto usa a NEXORA. Se o Android matar o processo, rode de novo (ou apenas a última linha que o script imprime).
4. No chat da NEXORA, `/status` deve mostrar `Dev Core: ativo ... — toolchain real`.

A partir daí, toda missão usa o Dev Core automaticamente: arquivos, comandos e
verificação (`npm test`, `tsc`, `pytest`, etc.) acontecem no mesmo diretório, e o
resultado aparece no chat com o selo "Verificado".

## Como o app decide
`src/runtime/toolchainProbe.ts`:
- procura a URL salva pelo usuário ou `http://127.0.0.1:9932/health`;
- valida o `/health` real antes de declarar Dev Core ativo;
- informa `webContainerCapable` honestamente;
- sem Dev Core, cai na VM BusyBox e diz isso no `/status`.

Fontes de referência (ideias, não código copiado):
`omnimind-ai/OmniBot` (AGPL-3.0), `Ultra-Guru/Aroxagent` (sem licença),
`maitrungduc1410/vivari` (MIT), `stackblitz/webcontainer-core`.
