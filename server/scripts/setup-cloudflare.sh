#!/usr/bin/env bash
# Configura e publica o NEXORA CORE na Cloudflare (Workers AI + D1).
# Requer: CLOUDFLARE_API_TOKEN com permissões Workers Scripts: Edit, Workers AI: Read, D1: Edit.
set -euo pipefail

cd "$(dirname "$0")/.."

if [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then
  echo "Erro: exporte CLOUDFLARE_API_TOKEN antes de rodar."
  echo "Crie o token em https://dash.cloudflare.com/profile/api-tokens"
  exit 1
fi

if ! command -v npx >/dev/null 2>&1; then
  echo "Erro: npx (Node.js) não encontrado."
  exit 1
fi

echo "1/4 Verificando conta Cloudflare..."
npx wrangler whoami

echo "2/4 Criando banco D1 para rate limit..."
DB_OUTPUT=$(npx wrangler d1 create nexora-core-limits 2>&1 || true)
echo "$DB_OUTPUT"
DB_ID=$(echo "$DB_OUTPUT" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1 || true)

if [ -n "$DB_ID" ]; then
  python3 - "$DB_ID" <<'PY'
import re, sys
from pathlib import Path
db_id = sys.argv[1]
p = Path("wrangler.toml")
s = p.read_text()
if "[[d1_databases]]" in s:
    s = re.sub(r'database_id\s*=\s*"[^"]*"', f'database_id = "{db_id}"', s)
else:
    s += f'\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "nexora-core-limits"\ndatabase_id = "{db_id}"\n'
p.write_text(s)
PY
  echo "database_id gravado em wrangler.toml"
  echo "Aplicando migração..."
  npx wrangler d1 migrations apply nexora-core-limits --remote
else
  echo "Aviso: banco D1 não criado automaticamente (já existe?)."
  echo "Se quiser rate limit, crie com: npx wrangler d1 create nexora-core-limits"
fi

echo "3/4 Chave de API (NEXORA_API_KEY)"
if [ -z "${NEXORA_API_KEY:-}" ]; then
  echo "Digite a chave que o app vai usar (ou deixe vazio para gerar):"
  read -r -s NEXORA_API_KEY < /dev/tty || true
  echo
fi
if [ -z "${NEXORA_API_KEY:-}" ]; then
  NEXORA_API_KEY=$(node -e "console.log('nxr_' + require('node:crypto').randomBytes(24).toString('hex'))")
  echo "Chave gerada: $NEXORA_API_KEY (guarde ela!)"
fi
printf '%s' "$NEXORA_API_KEY" | npx wrangler secret put NEXORA_API_KEY

echo "4/4 Publicando Worker..."
npx wrangler deploy

echo
echo "Pronto. No app NEXORA use:"
echo "  URL base: https://nexora-core.<sua-conta>.workers.dev/v1"
echo "  Chave:    a NEXORA_API_KEY configurada acima"
echo "  Modelo:   nexora-1"
