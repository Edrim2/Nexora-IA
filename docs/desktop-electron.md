# NEXORA AI — Desktop (Windows .exe, macOS e Linux)

Este documento descreve o modo desktop via **Electron**. Ele **não é um porte nativo** nem um clone de outro assistente: é a mesma interface React/Vite do NEXORA AI empacotada como aplicativo desktop (Windows, macOS e Linux), com isolamento de processo e sem Node no renderer.

## Requisitos

- **Node.js 22 ou 24** (o projeto foi verificado com Node 24).
- **Windows 10/11 x64** para gerar e executar o instalador NSIS.
- **7–8 GB livres** para dependências + Electron + artefatos.
- Para IA local: `llama.cpp`/`llama-server` em `http://127.0.0.1:9931` com um modelo GGUF compatível.

> **Windows 7/8/8.1:** o Electron atual não suporta esses sistemas. A trilha Legacy continua **planejada e não implementada**. Não apresente este EXE como compatível com Windows 7.

## Instalação

```bash
npm install
```

## Desenvolvimento (Vite + Electron)

```bash
npm run electron:dev
```

O comando:

1. compila `electron/main.ts` e `electron/preload.ts` para `electron/dist/`;
2. inicia o Vite em `127.0.0.1:5173`;
3. espera o servidor responder;
4. abre o Electron apontando para `VITE_DEV_SERVER_URL`.

O renderer abre DevTools automaticamente quando não está empacotado.

## Gerar os instaladores desktop

```bash
npm run electron:build        # Windows: instalador NSIS + portable (x64)
npm run electron:build:mac    # macOS: DMG + ZIP universal (Intel + Apple Silicon)
npm run electron:build:linux  # Linux: AppImage + .deb (x64)
```

Saída esperada em `release/`:

```text
Nexora-IA-<versao>-setup.exe
Nexora-IA-<versao>-portable.exe
Nexora-IA-<versao>-mac-universal.dmg / .zip
Nexora-IA-<versao>-linux-x86_64.AppImage / Nexora-IA-<versao>-linux-amd64.deb
```

Para gerar apenas a pasta desempacotada do Windows (mais rápido, útil para diagnóstico):

```bash
npm run electron:build:dir
```

Saída: `release/win-unpacked/`.

O config fica em `electron/electron-builder.yml` e é usado por todos os
workflows (`--config electron/electron-builder.yml`). Ele define
`npmRebuild: false`: o app não tem dependências nativas para recompilar e
isso evita o `@electron/rebuild`/`node-gyp` falhar no runner
`windows-2025-vs2026` (que ainda não é detectado pelo node-gyp embutido).

## Pelo GitHub Actions (recomendado se você não tem a plataforma)

Workflows:

- Windows: [`.github/workflows/desktop-exe.yml`](../.github/workflows/desktop-exe.yml)
- macOS: [`.github/workflows/macos.yml`](../.github/workflows/macos.yml)
- Linux: [`.github/workflows/linux.yml`](../.github/workflows/linux.yml)
- Web: [`.github/workflows/web-build.yml`](../.github/workflows/web-build.yml)

1. Envie a branch (nunca `main` sem autorização explícita) e a tag `V<versao>`.
2. Abra **Actions → workflow desejado → Run workflow** (ou aguarde o push da tag).
3. Baixe o artefato (`NEXORA-AI-Windows-EXE`, `Nexora-AI-macOS`,
   `Nexora-AI-Linux`, `Nexora-AI-Web-v<versao>`) ou baixe direto da GitHub
   Release, onde cada workflow anexa seus arquivos + `SHA256SUMS-*.txt`.

O workflow do Windows roda em `windows-latest`: `npm ci`, `npm run build`,
`npm run electron:compile` e
`npx electron-builder --win --x64 --config electron/electron-builder.yml --publish never`
(com uma segunda tentativa automática em caso de falha transitória).

## O que foi ajustado em relação ao rascunho inicial

| Rascunho | Problema | Solução aplicada |
|---|---|---|
| `@capacitor-community/electron` | Duplica o build; Capacitor aqui é para Android | **Não usado**. Electron puro + Vite. |
| `ts-node electron/main.ts` | Electron não executa TypeScript sozinho de forma confiável; `__dirname` e CommonJS ficam ambíguos | Compilação com `tsc -p electron/tsconfig.json` para `electron/dist/`. |
| `@types/electron` | Pacote obsoleto; Electron já traz tipos | Removido; `electron` + `@types/node`. |
| `NODE_ENV=dev` | Não inicia o Vite; a janela abriria em branco | `VITE_DEV_SERVER_URL` + `concurrently` + `wait-on`. |
| `electron:build` só `vite build` | `electron/dist/main.js` poderia não existir | `electron:build` compila o Electron antes do `electron-builder`. |
| `vite.config.ts` sem `base` | `file://` não resolve `/assets/...` | `base: "./"`. |
| `package.json` com `"type": "module"` | `main.js` seria tratado como ESM e `__dirname` falharia | `electron/package.json` com `"type": "commonjs"`. |
| `main.js` sem `files` corretos | Instalador sem `dist` ou sem `electron/dist` | `files` explícito no `electron-builder.yml`. |
| Ícone ausente | Build quebra ou usa ícone padrão | `build/icon.ico` + `build/icon.png` gerados. |

## Segurança

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- `webSecurity: true`
- `setWindowOpenHandler` abre links externos no navegador e nega janelas internas.
- `will-navigate` bloqueia navegação para fora do app.
- `will-attach-webview` é bloqueado.
- Preload expõe apenas `isDesktop`, `platform` e versões; **não** expõe `fs`, `child_process` ou IPC arbitrário.
- CORS é injetado **somente** para `127.0.0.1`/`localhost`, para o `llama.cpp` local. Nunca para a internet aberta.

## IA local no desktop

O renderer usa `fetch` normal (não `CapacitorHttp`, que é Android). O Electron injeta CORS apenas em loopback para permitir:

```text
http://127.0.0.1:9931
```

Sem `llama.cpp` + modelo, o app mostra indisponível e **não simula** resposta.

## Limitações honestas

- **Não é um app nativo Win32.** É Electron (Chromium + Node no processo principal).
- **Não é assinado.** O Windows SmartScreen pode alertar. Para assinatura, configure `CSC_LINK` e `CSC_KEY_PASSWORD` em secrets do GitHub Actions (nunca no repositório/chat).
- **Build cruzado:** gerar EXE em Linux/macOS pode exigir Wine; o caminho recomendado é Windows ou o workflow `windows-latest`.
- **Windows 7/8:** não suportado pelo Electron atual.
- **Sem motor de IA embutido.** O EXE não inclui LLM/modelo/pesos.
- **Nada é enviado ao GitHub sem autorização explícita.**
