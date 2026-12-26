# Publicação NEXORA-IA — builds, instalação e smoke tests

Guia de como gerar e publicar uma versão do NEXORA-IA (projeto autoral do
Edrim2, licença MIT) para qualquer pessoa: Android, Windows, Mac, Linux e web.

Status da Sprint 2: **workflows prontos e disparados por tag `V*`**. O APK
debug já é publicado na release; Windows/macOS/Linux/web anexam seus artefatos
na mesma release. Falta rodar o checklist de smoke tests abaixo em cada
plataforma. Não marcar uma plataforma como "testada" sem rodar o checklist nela.

## Matriz de builds

Todos os workflows rodam em push de tag `V*` e publicam na mesma GitHub
Release (cada um cria a release se ainda não existir) e também aceitam
`workflow_dispatch` manual.

| Plataforma | Workflow | Artefato na release |
|---|---|---|
| Android (debug) | `android-apk.yml` | `app-debug.apk` + `SHA256SUMS-android.txt` |
| Android (release assinado) | `android-release.yml` | `Nexora-AI-APK-Release-v<versao>` + `SHA256SUMS.txt` (manual; exige secrets) |
| Windows | `desktop-exe.yml` | `Nexora-IA-<versao>-setup.exe` (NSIS) + `Nexora-IA-<versao>-portable.exe` + `SHA256SUMS-windows.txt` |
| macOS | `macos.yml` | `Nexora-IA-<versao>-mac-universal.dmg` + `.zip` (Intel + Apple Silicon) + `SHA256SUMS-macos.txt` |
| Linux | `linux.yml` | `Nexora-IA-<versao>-linux-x86_64.AppImage` + `Nexora-IA-<versao>-linux-amd64.deb` + `SHA256SUMS-linux.txt` |
| Web | `web-build.yml` | `Nexora-AI-<versao>-web.zip` + `SHA256SUMS-web.txt` + artefato `dist/` |

Os instaladores desktop saem **sem assinatura** por enquanto (sem certificado
pago da Apple/Microsoft). Os avisos abaixo são esperados — a release explica
isso em vez de fingir que não acontece.

Para gerar localmente na sua máquina (o build web + compilação do Electron já
são feitos pelos scripts): `npm run electron:build` (Windows),
`npm run electron:build:mac` (macOS) e `npm run electron:build:linux` (Linux).
Os arquivos saem em `release/`.

## Android release: gerar a chave uma única vez

A chave de assinatura é permanente: perdê-la significa não conseguir
atualizar o app dos usuários (o Android recusa APK com assinatura diferente).
Guarde o keystore e as senhas num lugar seguro, **nunca** commite no repo.

```bash
keytool -genkeypair -v \
  -keystore nexora-release.keystore \
  -alias nexora -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 nexora-release.keystore > keystore.b64   # Linux; no macOS: base64 -i nexora-release.keystore
```

Secrets em *Settings → Secrets and variables → Actions*:

| Secret | Valor |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | conteúdo do `keystore.b64` |
| `ANDROID_KEYSTORE_PASSWORD` | senha do keystore |
| `ANDROID_KEY_ALIAS` | `nexora` |
| `ANDROID_KEY_PASSWORD` | senha da chave |

> Atenção: quem já instalou o APK **debug** das Actions e instalar o
> **release** (assinatura diferente) recebe erro de assinatura diferente —
> precisa desinstalar o debug antes (perde os dados locais). Avise isso na
> nota da primeira release assinada.

## Verificar checksum (conferir se o download está íntegro)

Cada workflow gera um `SHA256SUMS.txt`. Para conferir um arquivo baixado:

```powershell
# Windows (PowerShell)
Get-FileHash .\Nexora-AI-0.1.0-x64.exe -Algorithm SHA256
```

```bash
# macOS / Linux, dentro da pasta com os arquivos da release
shasum -a 256 -c SHA256SUMS.txt     # macOS
sha256sum -c SHA256SUMS.txt         # Linux
```

## Instalação (do ponto de vista de quem baixou)

### Android

1. Baixe o APK da release no celular.
2. Se o Android perguntar, permita instalar por este navegador/arquivos
   (fontes desconhecidas só para esse app).
3. Instale. Para atualizar depois, baixe o APK novo e instale **por cima**
   do antigo (mesma assinatura): o progresso fica no aparelho.

### Windows

- **Instalador** (`-setup`): assistente com escolha de pasta e atalhos.
- **Portable** (`.exe`): roda direto, sem instalar.
- Sem assinatura, o SmartScreen pode avisar: **Mais informações → Executar
  assim mesmo**. Só baixe de `github.com/Edrim2/Nexora-IA/releases`.

### macOS

1. DMG: abra, arraste o app para **Aplicações**. ZIP: descompacte o `.app`.
2. Sem assinatura/notarização, o Gatekeeper bloqueia na primeira abertura:
   clique com botão direito no app → **Abrir** → confirme; ou em
   *Ajustes → Privacidade e Segurança* → **Abrir Mesmo Assim**.
3. Build universal: funciona em Mac Intel e Apple Silicon (M1/M2/M3...).

### Linux

```bash
chmod +x Nexora-AI-*.AppImage
./Nexora-AI-*.AppImage
```

Ou o `.deb`: `sudo dpkg -i Nexora-AI-*.deb` (se der erro de dependência:
`sudo apt install -f`).

### Web

Descompacte o artefato e sirva a pasta `dist/` com qualquer servidor
estático (ex.: `python3 -m http.server 8080 --directory dist` e abra
`http://127.0.0.1:8080/`). Não abra o `index.html` com dois cliques:
módulos ES são bloqueados em `file://`.

## Smoke test obrigatório antes de publicar

Baixar da release (ou do artefato), instalar **limpo** e conferir. Registrar
aqui o resultado por plataforma:

| Plataforma | Sistema/versão | Instalou | Abriu | Chat respondeu | Fechou/reabriu | Data | Resultado |
|---|---|---|---|---|---|---|---|
| Android release | — | ☐ | ☐ | ☐ | ☐ | — | NÃO TESTADO |
| Windows | — | ☐ | ☐ | ☐ | ☐ | — | NÃO TESTADO |
| macOS (Apple Silicon) | — | ☐ | ☐ | ☐ | ☐ | — | NÃO TESTADO |
| macOS (Intel) | — | ☐ | ☐ | ☐ | ☐ | — | NÃO TESTADO |
| Linux | — | ☐ | ☐ | ☐ | ☐ | — | NÃO TESTADO |
| Web | — | ☐ | ☐ | ☐ | ☐ | — | NÃO TESTADO |

"Chat respondeu" = modo padrão **Grátis sem chave** (Pollinations) ou outro
caminho configurado nas Configurações.

## Limitações conhecidas nesta versão

- **Instaladores sem assinatura** (Windows SmartScreen / Gatekeeper no Mac)
  até existir orçamento para certificado/notarização.
- **IA local por plataforma**: guia completo em [`ia-local.md`](ia-local.md)
  (Ollama/llama.cpp no PC, servidor lateral opcional no Electron, celular
  como cliente na LAN ou como servidor via Termux). Inferência embutida no
  APK ainda não existe — spike decidida para llama.cpp/JNI, pendente de
  build Android para testar.
- **NEXORA CORE**: `/api/chat` já exige token de dispositivo + rate-limit
  (30/min) e falha fechado sem D1 (503) — guia em [`core.md`](core.md).
  Pendente só o deploy real na conta Cloudflare do autor (criar o D1,
  trocar o `database_id` placeholder e definir `CORE_ADMIN_TOKEN`).
- Memória local em `localStorage` + espelho IndexedDB no navegador/Electron/
  WebView (teto de 50 conversas, por aparelho); backend SQLite nativo no
  Android ainda não implementado. Limpar os dados do app/navegador apaga a
  memória local — exporte o backup em Configurações → Memória salva.

## Processo de release (resumo)

1. Subir a versão nos três lugares (`package.json`, `src/runtime/updateCheck.ts`
   e `version.json` com notas + URL da release).
2. Enviar a branch e a tag `V<versao>` (ex.: `V1.0.32`). Os workflows Android,
   Windows, macOS, Linux e web rodam na tag e anexam os artefatos na mesma
   GitHub Release.
3. Baixar os artefatos, rodar o smoke test por plataforma e preencher a
   tabela acima (secrets de assinatura são opcionais e só valem para o AAB).
4. Conferir a release e os checksums `SHA256SUMS-*.txt` anexados.
