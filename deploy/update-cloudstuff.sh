#!/usr/bin/env bash
set -Eeuo pipefail
APP="$(cd "$(dirname "$0")/.." && pwd)"
BRANCH="devin/1778239034-universal-template"
cd "$APP"
fail() { echo "ОШИБКА: $*" >&2; exit 1; }
[[ "$(git branch --show-current)" == "$BRANCH" ]] || fail "Ожидается ветка $BRANCH"
[[ -f .env && -f crm/.env ]] || fail "Не найдены .env магазина или CRM"
[[ -f prisma/migrations/0_init/migration.sql && -f prisma/migrations/202612080001_reliable_lead_delivery/migration.sql ]] || fail "Не найдены baseline или новая миграция"
ACTIVE_COUNT=0
for dir in prisma/migrations/*; do
  [[ -d "$dir" ]] || continue
  name="${dir##*/}"
  [[ "$name" == "0_init" || "$name" == "202612080001_reliable_lead_delivery" ]] || fail "Старая миграция активна: $name; выполните deploy/prepare-prisma-history.sh и push"
  ACTIVE_COUNT=$((ACTIVE_COUNT + 1))
done
[[ "$ACTIVE_COUNT" -eq 2 ]] || fail "В активной prisma/migrations должны остаться ровно две миграции"
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
[[ -s "$NVM_DIR/nvm.sh" ]] && source "$NVM_DIR/nvm.sh"
command -v nvm >/dev/null 2>&1 && nvm use 22 >/dev/null
[[ "$(node -p 'process.versions.node.split(".")[0]')" == "22" ]] || fail "Требуется Node.js 22"
NODE22="$(command -v node)"
export CLOUDSTUFF_NODE22="$NODE22"
PM2_BIN="$(command -v pm2 || true)"
if [[ -z "$PM2_BIN" ]]; then PM2_BIN="$(find "$NVM_DIR/versions/node" -path '*/bin/pm2' -type f 2>/dev/null | sort -V | tail -n 1)"; fi
[[ -n "$PM2_BIN" && -x "$PM2_BIN" ]] || fail "PM2 не найден"

# Back up configuration and all persistent data BEFORE changing configuration.
BACKUP="/var/backups/cloudstuff/unified-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP"; chmod 700 "$BACKUP"
cp -a .env crm/.env "$BACKUP/"
DB_PATH="$(python3 - <<'PY'
from pathlib import Path
from urllib.parse import unquote
values = {}
for line in Path('.env').read_text().splitlines():
    s=line.strip()
    if s and not s.startswith('#') and '=' in s:
        k,v=s.split('=',1); values[k.strip()]=v.strip().strip('"').strip("'")
url=values['DATABASE_URL']
if not url.startswith('file:'): raise SystemExit('Нужен SQLite DATABASE_URL')
p=Path(unquote(url[5:].split('?',1)[0]))
if not p.is_absolute(): p=(Path.cwd()/p).resolve()
if not p.is_file(): raise SystemExit('База не найдена: '+str(p))
print(p)
PY
)"
python3 - "$DB_PATH" "$BACKUP/store.sqlite3" <<'PY'
import sqlite3,sys
src=sqlite3.connect(sys.argv[1],timeout=30); dst=sqlite3.connect(sys.argv[2]); src.backup(dst)
check=dst.execute('PRAGMA integrity_check').fetchone()[0]
if check!='ok': raise SystemExit('Backup integrity_check failed: '+check)
print('Резервная копия магазина: OK'); src.close(); dst.close()
PY
if [[ -d public/uploads ]]; then tar -czf "$BACKUP/uploads.tar.gz" -C public uploads; fi
CRM_DATA_DIR="$(python3 - <<'PY'
from pathlib import Path
v={}
for line in Path('crm/.env').read_text().splitlines():
 s=line.strip()
 if s and not s.startswith('#') and '=' in s:
  k,x=s.split('=',1); v[k.strip()]=x.strip().strip('"').strip("'")
p=Path(v.get('DATA_DIR','./data'))
if not p.is_absolute(): p=(Path('crm')/p).resolve()
print(p)
PY
)"
if [[ -d "$CRM_DATA_DIR" ]]; then tar -czf "$BACKUP/crm-data.tar.gz" -C "$(dirname "$CRM_DATA_DIR")" "$(basename "$CRM_DATA_DIR")"; fi
echo "Backup: $BACKUP"

# Normalize only non-secret endpoints/mode. Existing secret values are never replaced.
python3 - <<'PY'
from pathlib import Path
def load(path):
    d = {}
    for line in Path(path).read_text().splitlines():
        s = line.strip()
        if s and not s.startswith('#') and '=' in s:
            k, v = s.split('=', 1); d[k.strip()] = v.strip().strip('"').strip("'")
    return d
def update(path, values):
    lines = Path(path).read_text().splitlines(); seen = set()
    for i, line in enumerate(lines):
        s = line.strip()
        if not s or s.startswith('#') or '=' not in s: continue
        key = s.split('=', 1)[0].strip()
        if key in values: lines[i] = f'{key}="{values[key]}"'; seen.add(key)
    for key, value in values.items():
        if key not in seen: lines.append(f'{key}="{value}"')
    Path(path).write_text('\n'.join(lines) + '\n'); Path(path).chmod(0o600)
store, crm = load('.env'), load('crm/.env')
need_store = ['DATABASE_URL','JWT_SECRET','ADMIN_EMAIL','CLOUDSTUFF_INTEGRATION_SECRET','OUTBOX_CRON_SECRET','SMTP_SERVICE_URL','SMTP_API_KEY','SMTP_FROM_EMAIL']
need_crm = ['SECRET_KEY','ADMIN_EMAIL','ADMIN_PASSWORD','DATA_DIR','CLOUDSTUFF_INTEGRATION_SECRET']
missing = [f'STORE:{k}' for k in need_store if not store.get(k)] + [f'CRM:{k}' for k in need_crm if not crm.get(k)]
if missing: raise SystemExit('Не заполнены настройки: ' + ', '.join(missing))
if store['CLOUDSTUFF_INTEGRATION_SECRET'] != crm['CLOUDSTUFF_INTEGRATION_SECRET']: raise SystemExit('Integration secret не совпадает')
if store['ADMIN_EMAIL'].lower() != crm['ADMIN_EMAIL'].lower(): raise SystemExit('ADMIN_EMAIL магазина и CRM должен совпадать')
if not store['DATABASE_URL'].startswith('file:'): raise SystemExit('Ожидается SQLite база магазина')
update('.env', {'RUCRM_API_URL':'http://127.0.0.1:3101', 'NEXT_PUBLIC_BASE_URL':'https://cloudstuff.ru'})
update('crm/.env', {
    'CRM_PORT':'3101', 'CRM_HOST':'127.0.0.1', 'CLOUDSTUFF_EMBEDDED':'1',
    'PUBLIC_URL':'https://cloudstuff.ru/admin/workspace',
    'SMTP_URL':store['SMTP_SERVICE_URL'], 'SMTP_API_KEY':store['SMTP_API_KEY'],
    'MAIL_FROM':store['SMTP_FROM_EMAIL']
})
print('Конфигурация проверена; единый режим и общий почтовый провайдер включены; секреты не выводились.')
PY

# CloudStuff's existing Nginx target is 3006. Do not stop unknown port owners.
if ss -ltn | grep -qE '[:.]3006[[:space:]]'; then fail "Порт 3006 занят; не останавливаю чужой процесс"; fi
if ss -ltn | grep -qE '[:.]3101[[:space:]]'; then fail "Внутренний порт 3101 занят; не останавливаю чужой процесс"; fi

# Install exact lockfile dependencies before invoking the repository's Prisma CLI.
npm ci
npx prisma validate

# The failed historical init stopped at its first CREATE TABLE and changed no application data.
# Prisma resolve expects the failed migration directory to be present, so restore it
# temporarily from the audit archive, mark it rolled back, then remove it again.
FAILED_MIGRATION="20260430143627_init"
FAILED_ACTIVE="prisma/migrations/$FAILED_MIGRATION"
FAILED_ARCHIVED="prisma/migrations_archive/$FAILED_MIGRATION"
RESTORED_FAILED_MIGRATION=0
if [[ ! -d "$FAILED_ACTIVE" && -f "$FAILED_ARCHIVED/migration.sql" ]]; then
  cp -a "$FAILED_ARCHIVED" "$FAILED_ACTIVE"
  RESTORED_FAILED_MIGRATION=1
fi
cleanup_failed_migration() {
  if [[ "$RESTORED_FAILED_MIGRATION" == "1" ]]; then rm -rf "$FAILED_ACTIVE"; fi
}
trap cleanup_failed_migration EXIT
npx prisma migrate resolve --rolled-back "$FAILED_MIGRATION"
cleanup_failed_migration
RESTORED_FAILED_MIGRATION=0
trap - EXIT

npm run crm:check
npm run migrate
npx prisma migrate status
npm run crm:migrate

NODE_OPTIONS="--max-old-space-size=4096" npm run build

# Replace only CloudStuff PM2 entries; leave every other project untouched.
"$PM2_BIN" stop cloudstuff >/dev/null 2>&1 || true
"$PM2_BIN" delete cloudstuff >/dev/null 2>&1 || true
"$PM2_BIN" delete cloudstuff-crm >/dev/null 2>&1 || true
export CLOUDSTUFF_NODE22="$NODE22"
"$PM2_BIN" start ecosystem.config.cjs --only cloudstuff --update-env
"$PM2_BIN" save

python3 - <<'PY'
from pathlib import Path
secret=''
for line in Path('.env').read_text().splitlines():
    if line.startswith('OUTBOX_CRON_SECRET='):
        secret=line.split('=',1)[1].strip().strip('"').strip("'")
if len(secret)<32: raise SystemExit('OUTBOX_CRON_SECRET некорректен')
Path('/etc/cloudstuff-outbox.env').write_text('OUTBOX_CRON_SECRET='+secret+'\n'); Path('/etc/cloudstuff-outbox.env').chmod(0o600)
PY
install -m 0644 deploy/cloudstuff-outbox.service /etc/systemd/system/
install -m 0644 deploy/cloudstuff-outbox.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now cloudstuff-outbox.timer

for attempt in $(seq 1 30); do curl --silent --fail http://127.0.0.1:3006/ >/dev/null && break; sleep 2; done
curl --fail --silent --show-error http://127.0.0.1:3006/ >/dev/null
curl --fail --silent --show-error http://127.0.0.1:3006/admin/workspace/api/health >/dev/null
"$PM2_BIN" status
systemctl is-active cloudstuff-outbox.timer
echo "CLOUDSTUFF UNIFIED DEPLOYMENT COMPLETED"
echo "Backup: $BACKUP"
