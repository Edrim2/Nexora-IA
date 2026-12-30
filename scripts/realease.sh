#!/usr/bin/env bash
# Release em um comando: add + commit + tag + push
# Uso: bash scripts/release.sh [versao]
set -euo pipefail

cd "$(dirname "$0")/.."

VERSION="${1:-$(node -p 'require("./package.json").version')}"
TAG="V${VERSION}"
MSG="release: ${TAG} - Usabilidade e autonomia aprimoradas"

echo "==> Preparando ${TAG}..."
git add -A
if git diff --cached --quiet; then
  echo "Nenhuma alteração para commitar."
else
  git commit -m "${MSG}"
fi

if git rev-parse -q --verify "refs/tags/${TAG}" >/dev/null; then
  echo "Tag ${TAG} já existe."
else
  git tag "${TAG}"
fi

echo "==> Enviando para o GitHub..."
git push origin HEAD --tags
echo "==> Pronto! Crie a release no GitHub selecionando a tag ${TAG}."
