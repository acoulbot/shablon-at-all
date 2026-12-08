#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [[ "$NODE_MAJOR" -lt 22 ]]; then
  echo "Требуется Node.js 22+. Текущая версия: $(node -v)" >&2
  exit 1
fi
if [[ ! -f .env ]]; then
  echo "Не найден .env в корне. Создайте его по .env.example, сохранив текущий DATABASE_URL." >&2
  exit 1
fi
if [[ ! -f crm/.env ]]; then
  echo "Не найден crm/.env. Создайте его по crm/.env.example и задайте секреты CRM." >&2
  exit 1
fi

npm ci
npx prisma validate
npm run build
npm run crm:check
echo "Подготовка завершена. Скрипт не применял миграции и не перезапускал PM2."
