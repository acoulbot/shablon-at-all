#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")/.."
MIGRATIONS="prisma/migrations"
ARCHIVE="prisma/migrations_archive"
KEEP_1="0_init"
KEEP_2="202612080001_reliable_lead_delivery"
[[ -f "$MIGRATIONS/$KEEP_1/migration.sql" ]] || { echo "Не найден committed baseline $KEEP_1" >&2; exit 1; }
[[ -f "$MIGRATIONS/$KEEP_2/migration.sql" ]] || { echo "Не найдена миграция $KEEP_2" >&2; exit 1; }
mkdir -p "$ARCHIVE"
for dir in "$MIGRATIONS"/*; do
  [[ -d "$dir" ]] || continue
  name="${dir##*/}"
  [[ "$name" == "$KEEP_1" || "$name" == "$KEEP_2" ]] && continue
  [[ -e "$ARCHIVE/$name" ]] && { echo "Архив уже содержит $name; остановка" >&2; exit 1; }
  git mv "$dir" "$ARCHIVE/$name"
  echo "Архивирована: $name"
done
cat > "$ARCHIVE/README.md" <<'EOF'
# Archived Prisma migrations

Исторические migration.sql до production baseline. Они сохранены в Git для аудита,
но не находятся в активном Prisma migrations path. Активная история: 0_init и
миграции, созданные после baseline.
EOF
echo "Активные миграции:"
for dir in "$MIGRATIONS"/*; do
  if [[ -d "$dir" ]]; then basename "$dir"; fi
done
