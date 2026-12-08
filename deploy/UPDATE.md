# CloudStuff — единая платформа

Публичный домен: `cloudstuff.ru`. Существующий Nginx уже проксирует на `127.0.0.1:3006` и не меняется. Порт `3000` занят TopHitStore и не используется CloudStuff.

## Архитектура

- Один PM2-процесс `cloudstuff`.
- Next.js storefront + admin слушает `127.0.0.1:3006`.
- CRM API запускается внутри того же Node.js-процесса и слушает только `127.0.0.1:3101`.
- CRM workspace доступен в том же origin под `/admin/workspace/`, встроен в родительскую CRM-навигацию и получает короткоживущий одноразовый HMAC SSO assertion от CloudStuff admin.
- Не используется отдельный PM2 `cloudstuff-crm`, публичный порт 3101 или отдельный `crm.cloudstuff.ru`.
- Каталог и заказы остаются в текущей SQLite БД магазина. CRM-контакты, диалоги, задачи и сделки остаются в отдельной приватной SQLite БД `/var/lib/cloudstuff-crm/rucrm.db`; они не смешиваются в одну таблицу, но доступны в одной административной панели и связываются подписанными событиями заказов.

## Обновление GitHub на рабочем компьютере — один раз

Сначала получить commit с production baseline, который уже был создан на сервере:

```bash
git pull --ff-only origin devin/1778239034-universal-template
```

Затем распаковать overlay-патч в корень этого checkout с заменой файлов, выполнить Git Bash:

```bash
bash deploy/prepare-prisma-history.sh
git add -A
git commit -m "Unify CloudStuff CRM admin workspace"
git push origin devin/1778239034-universal-template
```

`prepare-prisma-history.sh` сохраняет старые 19 миграций в `prisma/migrations_archive` для аудита и оставляет в активной истории только baseline `0_init` и последующую миграцию `202612080001_reliable_lead_delivery`. Файл baseline `0_init/migration.sql` из commit `28007a6` не перегенерировать и не заменять.

## Обновление production одной командой

Выполнить от `root` на сервере:

```bash
cd /var/www/cloudstuff && export NVM_DIR="$HOME/.nvm" && source "$NVM_DIR/nvm.sh" && nvm use 22 && git fetch origin devin/1778239034-universal-template && git reset --hard origin/devin/1778239034-universal-template && bash deploy/update-cloudstuff.sh
```

Скрипт:

1. Проверяет ветку, активную историю миграций, Node.js, PM2, секреты и свободные порты.
2. Сначала сохраняет `.env`, `crm/.env`, SQLite БД магазина, CRM data (если уже есть) и `public/uploads`.
3. Настраивает только loopback endpoint и embedded-режим; существующие секреты не генерируются и не заменяются.
4. Устанавливает зависимости из lockfile.
5. Проверяет Prisma-схему и помечает единственную ошибочную историческую миграцию `20260430143627_init` как rolled back. Она упала на первом `CREATE TABLE Admin`, потому что таблица уже есть.
6. Применяет единственную новую migration `202612080001_reliable_lead_delivery` поверх baseline. Не запускает `db push`, `migrate reset` или seed.
7. Выполняет CRM-модульные проверки и инициализирует отдельную CRM SQLite базу.
8. Собирает Next.js и перезапускает только PM2 `cloudstuff` на `127.0.0.1:3006`; внутренний CRM listener на `127.0.0.1:3101` стартует в том же процессе.
9. Настраивает повторную доставку outbox через systemd timer.

Скрипт не останавливает и не перезапускает другие PM2-приложения, не использует порт 3000 и не меняет Nginx. `.env`, `crm/.env`, БД, пользовательские загрузки и CRM data исключены из Git-патча.

**Не использовать в production:** `prisma migrate reset`, `prisma db push`, `npm run seed`, `git clean -fd`.
