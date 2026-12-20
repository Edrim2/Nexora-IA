# NEXORA — Terminal Linux (emulador)

O NEXORA AI pode executar um **terminal Linux dentro do próprio app**, usando o
emulador **v86** (x86 → WebAssembly) com um guest Linux mínimo (Buildroot/busybox)
exposto por **console serial**.

- Emulador: [`v86`](https://github.com/copy/v86) (`libv86.js` + `v86.wasm`)
- Guest: Buildroot/BusyBox com shell em serial (`~%`)
- Filesystem: virtio-9p (`host9p`), workspace virtual `/workspace`
- Persistência: arquivos do workspace em `localStorage` (`nexora.linux.workspace.v1`)

## Como a feature está no Studio

- Aba **Linux VM** (`src/studio/Studio.tsx`) abre o terminal com xterm.js.
- **Iniciar / Reiniciar Linux**: sobe a VM (boot → `mkdir /workspace` → mount 9p → `cd /workspace`).
- **Enviar projeto**: grava os arquivos do projeto NEXORA na VM (cria diretórios e escreve).
- **Puxar do Linux**: lê o workspace da VM (`find /workspace -type f` + leitura via 9p) e devolve ao projeto.
- **Salvar workspace**: persiste o estado atual do workspace em `localStorage`.

## Assets e build

`scripts/fetch-v86.mjs` prepara o runtime em `public/nexora-linux/` (ignorado no git):

```bash
npm run prepare:linux   # copia v86 (lib+wasm) e baixa BIOS + bzimage
npm run dev              # predev roda o prepare
npm run build            # prebuild roda o prepare
```

O Vite copia `public/` para o `dist/`; o Capacitor empacota em `android/app/src/main/assets/public/`.
O workflow `.github/workflows/android-apk.yml` dispara o prepare automaticamente via `prebuild`.

## Robustez do shell

- O boot não depende do formato do prompt: o app pergunta ao shell
  (`echo N$((20+1))X`) até receber `N21X`, com limite de 180 s. (O prompt real
  desta imagem é `~%` - confirmado rodando a VM.)
- Na imagem v86 o 9p vem montado em `/mnt`; o app faz `mount --bind /mnt /workspace`
  para o workspace ficar em `/workspace` (montar o virtio de novo falha com
  "Device or resource busy"). Sem essa montagem, enviar/ler arquivos falha com
  mensagem clara em vez de "File not found".
- Cada comando recebe um marcador único no fim (`; echo __NX..._$?`), então a
  saída é capturada com o exit code mesmo se o prompt mudar.
- `git clone` de repositório GitHub é interceptado: a VM não tem git nem rede,
  então o app importa o repositório pela API para `/workspace` (sem subpasta).
- Heredocs (`<<EOF`) e editores interativos (`vi`, `nano`, `less`) são recusados
  com uma dica - eles travariam o console serial. Para escrever arquivos:
  `printf '%s\n' 'linha 1' 'linha 2' > arquivo`.

## Limites atuais

- Kernel guest 32-bit; sem 64-bit.
- Sem rede/pacotes por padrão no guest; foco em shell BusyBox + edição de arquivos.
- Boot leva tipicamente 10–30 s; memória inicial 64 MB (configurável no criador da VM).
- `SharedArrayBuffer` não é usado pelo v86 build atual; não requer cross-origin isolation.
- APK: runtime adiciona ~15 MB (lib + wasm + bios + bzimage).

## Testes

- `tests/linux-workspace.test.ts` cobre caminhos e persistência do workspace.
- `src/studio/linuxVm.ts` + `src/studio/LinuxTerminal.tsx` integram o terminal no Studio.
