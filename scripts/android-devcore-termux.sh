#!/usr/bin/env bash
# Transforma um Android sem root numa bancada real de desenvolvimento para a NEXORA.
#
# Rode DENTRO DO TERMUX (https://termux.dev), uma única vez:
#   bash android-devcore-termux.sh
#
# O que faz:
#   - instala proot-distro + Ubuntu 24.04 (sem root)
#   - instala Node 24 dentro do Ubuntu (necessário para rodar .ts direto)
#   - baixa o NEXORA Dev Core da branch configurada
#   - inicia o Dev Core em 127.0.0.1:9932 (o app detecta automaticamente)
#
# O app NEXORA continua sendo usado pelo chat; o terminal só precisa ser
# aberto UMA vez para a instalação. Depois é só tocar em "Atualizar" ou rodar
# este script de novo se o ambiente reiniciar.
set -euo pipefail

NEXORA_BRANCH="${NEXORA_BRANCH:-feature/nexora-desktop-electron}"
NEXORA_RAW="${NEXORA_RAW:-https://raw.githubusercontent.com/Edrim2/Nexora-IA/${NEXORA_BRANCH}}"
DEV_CORE_PORT="${DEV_CORE_PORT:-9932}"
WORKSPACE="${WORKSPACE:-/root/nexora-workspace}"
CORE_DIR="/root/nexora-core"

echo "==> 1/5 Instalando proot-distro no Termux..."
pkg install -y proot-distro

if ! proot-distro list | grep -q "ubuntu"; then
  echo "==> 2/5 Instalando Ubuntu 24.04 via PRoot (pode levar alguns minutos)..."
  proot-distro install ubuntu
else
  echo "==> 2/5 Ubuntu já instalado."
fi

echo "==> 3/5 Instalando ferramentas e Node 24 dentro do Ubuntu..."
proot-distro login ubuntu -- bash -lc '
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl xz-utils bash git python3 python3-pip make g++ build-essential
if ! node -v 2>/dev/null | grep -q "^v2[2-9]"; then
  ARCH="$(uname -m)"
  case "$ARCH" in
    aarch64|arm64) NODE_ARCH="arm64" ;;
    x86_64|amd64) NODE_ARCH="x64" ;;
    *) echo "Arquitetura não suportada: $ARCH"; exit 1 ;;
  esac
  NODE_VER="v24.13.0"
  curl -fsSL "https://nodejs.org/dist/${NODE_VER}/node-${NODE_VER}-linux-${NODE_ARCH}.tar.xz" -o /tmp/node.tar.xz
  tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1
  rm -f /tmp/node.tar.xz
fi
node -v
'

echo "==> 4/5 Baixando o NEXORA Dev Core..."
proot-distro login ubuntu -- bash -lc "
set -e
mkdir -p '${CORE_DIR}/src' '${CORE_DIR}/src/devintelligence' '${WORKSPACE}'
BASE='${NEXORA_RAW}'
for f in agent/src/serve.ts agent/src/NodeCommandRunner.ts \
         src/devintelligence/TestRunner.ts src/devintelligence/Debugger.ts \
         src/devintelligence/policies.ts src/devintelligence/types.ts; do
  mkdir -p \"${CORE_DIR}/\$(dirname \"\${f}\")\"
  curl -fsSL \"\${BASE}/\${f}\" -o \"${CORE_DIR}/\${f}\"
done
"

echo "==> 5/5 Iniciando Dev Core em 127.0.0.1:${DEV_CORE_PORT}..."
echo "Deixe este processo aberto. Na NEXORA, /status deve mostrar 'Dev Core: ativo'."
echo "Para parar: Ctrl+C. Para religar: proot-distro login ubuntu -- NEXORA_DEV_CORE_POLICY=dev node ${CORE_DIR}/agent/src/serve.ts ${WORKSPACE} ${DEV_CORE_PORT}"

proot-distro login ubuntu -- bash -lc \
  "NEXORA_DEV_CORE_POLICY=dev exec node '${CORE_DIR}/agent/src/serve.ts' '${WORKSPACE}' '${DEV_CORE_PORT}'"
