# CloudStuff — этап 3: staging и интеграционная проверка

## Статус

Подготовлен технический комплект для отдельного staging-контура. Production-сервер, production-БД, DNS и PM2 не изменялись. Фактический staging ещё не развёрнут: для этого нужен доступ администратора сервера и точный путь к действующей SQLite-БД.

## Что исправлено в коде

### 1. Runtime теперь использует `DATABASE_URL`

До этого этапа Prisma CLI читал `DATABASE_URL` через `prisma.config.ts`, но runtime приложения игнорировал переменную и всегда открывал `<cwd>/dev.db`. Это могло приводить к ситуации, когда миграция применялась к одной БД, а приложение работало с другой.

Теперь `store/src/lib/prisma.ts` использует `resolveSqliteDatabaseUrl()`:

- относительный `file:./dev.db` разрешается от рабочей директории магазина и сохраняет старое поведение;
- абсолютный `file:/var/lib/.../cloudstuff-staging.db` открывает отдельный файл;
- неподдерживаемый тип базы отклоняется явно;
- seed и скрипт автокатегоризации также учитывают `DATABASE_URL`.

### 2. Staging защищён от поисковой индексации

При `STAGING_MODE=1`:

- корневые метаданные содержат `noindex, nofollow, noarchive, nosnippet`;
- `robots.txt` запрещает обход всех путей;
- Next.js добавляет `X-Robots-Tag` и `Cache-Control: no-store`;
- Google Analytics и Яндекс Метрика не загружаются.

Дополнительно staging virtual host должен быть закрыт Basic Auth на уровне Nginx. `robots.txt` сам по себе не является контролем доступа.

### 3. Обезличенная копия базы

`store/scripts/prepare-staging-db.py` использует SQLite backup API для консистентного снимка активной/WAL-базы. Источник открывается только для чтения. В staging-копии:

- имена, телефоны, email и адреса клиентов обезличиваются;
- пароли пользователей и администраторов становятся нерабочими;
- тексты переписки, свободные комментарии и отзывы заменяются тестовыми строками;
- visitor ID очищаются;
- таблицы кодов подтверждения и Outbox очищаются, чтобы не отправить старые production-события повторно;
- товарные записи, ID, SKU, slug, категории, связи, статусы и состав исторических заказов сохраняются.

Опционально копируются только raster-файлы JPG/JPEG/PNG/WebP из `public/uploads`; при повторном сохранении удаляются EXIF-метаданные. Другие форматы пропускаются. Для сохранения GIF/SVG/PDF потребуется отдельная проверка.

Скрипт никогда не перезаписывает существующий target DB/каталог.

### 4. Новые проверки

- `store/scripts/staging-smoke.mjs` проверяет основные страницы, robots/noindex, публичные API и закрытие административных API без токена.
- `store/scripts/staging-integration-smoke.ts` создаёт только синтетический callback в staging-БД, направляет email в локальный mock sink, специально имитирует недоступность CRM, проверяет статус failed, затем повторяет доставку в staging RuCRM и проверяет отсутствие повторного email.
- `store/scripts/create-staging-admin.ts` создаёт отдельную staging-учётную запись только при `STAGING_MODE=1` и пути БД с `stage` в названии.

## Подготовка на сервере

Ниже — инструкция для администратора сервера. Не запускать команды с production URL/секретами для staging и не применять миграции к основной базе.

### 1. Выяснить точный путь к базе и uploads

Не предполагать, что production-БД обязательно называется `dev.db`. Сначала определить путь фактического файла из рабочего кода и PM2 `exec cwd`. Перед копированием проверить свободное место и права пользователя сервиса.

### 2. Подготовить staging-каталоги

Пример размещения, который нужно согласовать с сервером:

```bash
sudo mkdir -p /var/www/cloudstuff-staging
sudo mkdir -p /var/lib/cloudstuff-staging
sudo chown -R <service-user>:<service-group> /var/www/cloudstuff-staging /var/lib/cloudstuff-staging
```

Скопировать архив в отдельную директорию, распаковать и не переиспользовать production `.env`:

```bash
cd /var/www/cloudstuff-staging
unzip cloudstuff-phase2.zip
cd cloudstuff-next-stage/store
```

### 3. Снять обезличенный SQLite snapshot

Подставить фактические пути, найденные в production. Пример только для иллюстрации:

```bash
python3 scripts/prepare-staging-db.py \
  --source-db /absolute/path/to/actual-production.sqlite \
  --target-db /var/lib/cloudstuff-staging/cloudstuff-staging.db \
  --source-uploads /absolute/path/to/production/public/uploads \
  --target-uploads /var/www/cloudstuff-staging/cloudstuff-next-stage/store/public/uploads
```

Если uploads не нужны, убрать оба аргумента `--source-uploads` и `--target-uploads`.

Скрипт выводит только количества строк, не выводит персональные данные. После создания проверить размер БД и `integrity_check` (скрипт выполняет эту проверку сам).

### 4. Подготовить отдельное окружение магазина

Сгенерировать отдельные случайные секреты для staging. Не копировать `JWT_SECRET`, SMTP credentials или CRM integration secret из production.

Минимальные переменные:

```bash
export NODE_ENV=production
export STAGING_MODE=1
export DATABASE_URL='file:/var/lib/cloudstuff-staging/cloudstuff-staging.db'
export NEXT_PUBLIC_BASE_URL='https://stage.example.net'
export JWT_SECRET='<отдельный-случайный-секрет-для-staging>'
export ADMIN_EMAIL='qa-admin@example.invalid'
export RUCRM_API_URL='https://crm-stage.example.net'
export CLOUDSTUFF_INTEGRATION_SECRET='<staging-only-secret-минимум-32-символа>'
export OUTBOX_CRON_SECRET='<другой-staging-only-secret>'
```

Для `SMTP_SERVICE_URL`/`SMTP_API_KEY` не использовать реальную production-почту. В интеграционном smoke test email-перехватчик запускается локально внутри скрипта и реальные письма не отправляются.

`NEXT_PUBLIC_BASE_URL` — build-time переменная: задавать её до `npm run build`. Нельзя собирать staging с `https://cloudstuff.ru`.

### 5. Проверить и применить миграции на staging

```bash
npm ci
npx prisma generate
npx prisma validate
npx prisma migrate status
```

Если Prisma сообщает о неизвестной/расходящейся истории миграций, остановиться и сравнить `_prisma_migrations` с фактической схемой. Не использовать `prisma db push` и не удалять `_prisma_migrations`, чтобы «починить» status.

Только если `migrate status` показывает ожидающую миграцию этапа 1 и история соответствует исходникам:

```bash
npx prisma migrate deploy
npm run lint
npm run build
```

`migrate deploy` применяется только к `/var/lib/cloudstuff-staging/cloudstuff-staging.db`.

### 6. Создать staging admin

Обезличенные production admin-учётные записи отключены. Создать отдельную учётную запись:

```bash
export STAGING_ADMIN_USERNAME='cloudstuff-stage-admin'
export STAGING_ADMIN_PASSWORD='<случайный-пароль-не-короче-16-символов>'
npm run staging:admin
unset STAGING_ADMIN_PASSWORD
```

Не использовать production-логин/пароль. Хранить пароль в менеджере секретов.

### 7. Запустить приложение отдельно от production

Например, на localhost порту 3101, с отдельным PM2 process name:

```bash
PORT=3101 pm2 start npm --name cloudstuff-staging -- start -- -p 3101
```

Проверить `pm2 describe cloudstuff-staging`, `exec cwd`, `DATABASE_URL` и отдельный log path. Нельзя менять существующий процесс `cloudstuff`.

Для веб-доступа создать отдельный virtual host с TLS и Basic Auth. За основу можно взять `store/deploy/nginx-staging.conf`. Создать htpasswd-файл вне репозитория:

```bash
sudo htpasswd -c /etc/nginx/cloudstuff-staging.htpasswd <stage-user>
```

### 8. Развернуть отдельную RuCRM staging

Использовать отдельную копию `crm/`, отдельную базу и отдельный домен. CRM требует Node.js 22 или выше. Установить `CLOUDSTUFF_INTEGRATION_SECRET` — тот же staging-only секрет, что у магазина. Не подключать staging-магазин к production RuCRM.

Проверки CRM:

```bash
cd crm
npm run check
```

Для отдельного тестового CRM-инстанса задать `CLOUDSTUFF_INTEGRATION_SECRET` и отдельный путь к SQLite data-файлу.

## Автоматические smoke-тесты

### HTTP smoke

```bash
cd store
STAGING_BASE_URL='https://stage.example.net' \
STAGING_BASIC_AUTH='stage-user:stage-password' \
npm run staging:smoke
```

Опционально проверить товар и категорию:

```bash
STAGING_PRODUCT_SLUG='<существующий-slug>' \
STAGING_CATEGORY_SLUG='<существующий-slug>' \
npm run staging:smoke
```

Успех требует HTTP 200 для страниц, `noindex`, `X-Robots-Tag`, запрета индексации через `robots.txt` и HTTP 401 для защищённых API без токена.

### End-to-end outbox -> email sink + RuCRM

Запускать только после того, как staging store и staging CRM доступны, CRM webhook настроен, а переменные ниже ссылаются исключительно на staging:

```bash
STAGING_MODE=1 \
DATABASE_URL='file:/var/lib/cloudstuff-staging/cloudstuff-staging.db' \
NEXT_PUBLIC_BASE_URL='https://stage.example.net' \
CLOUDSTUFF_STAGING_RUCRM_URL='https://crm-stage.example.net' \
CLOUDSTUFF_INTEGRATION_SECRET='<тот-же-staging-secret>' \
npm run staging:integration
```

Тест создаёт один синтетический callback с пометкой QA в staging-магазине; в CRM появляется тестовое обращение. Реальная почта не отправляется — email направляется в локальный mock sink процесса. События остаются в staging со статусом delivered; callback закрывается статусом `done`.

Проверяемые сценарии:

1. Outbox создаётся вместе с callback в одной транзакции.
2. Локальный email sink принимает одно уведомление.
3. При специально недоступной CRM событие получает статус failed.
4. После восстановления URL событие успешно повторяется и становится delivered.
5. Повторная обработка уже доставленного email не отправляет второе письмо.

## Чего этот этап не подтверждает

- Не подтверждает, что фактическая production-БД совпадает с Prisma schema из приложенного шаблона.
- Не подтверждает, что все реальные legacy URL соответствуют маршрутам этой рабочей копии.
- Не заменяет ручную проверку внешних платежей/доставки, если они используются.
- Не подтверждает правовой статус конкретных SKU и сценариев дистанционной торговли.
- Не разрешает production cutover.

## Условия допуска к следующему этапу

1. Есть sanitized staging DB и проверен Prisma migration status.
2. `npm ci`, `prisma generate`, `prisma validate`, `npm run lint`, `npm run build` проходят в staging.
3. HTTP smoke полностью проходит.
4. End-to-end outbox test проходит с отдельной staging RuCRM.
5. Проверены реальные ссылки/изображения нескольких товаров и категорий.
6. Проверена адаптивность desktop/mobile в браузере.
7. Есть согласованный план rollback и отдельный production backup.
8. Получен диагностический вывод действующего сервера и подтверждена идентичность production-кода с этой веткой.

## Проверки комплекта в локальной среде подготовки

На момент упаковки выполнены следующие проверки:

- CRM `npm run check`: линтер проверил 64 файла, замечаний нет; тестовый набор — 115 passed, 0 failed.
- `prepare-staging-db.py`: тестовый снимок создан из отдельной синтетической SQLite-базы; проверены обезличивание контактов/заказов/переписки, отключение admin-учётки, очистка EmailVerification/Outbox и `PRAGMA integrity_check = ok`.
- Копирование uploads: JPEG пересохранён без EXIF; неподдерживаемый PDF пропущен.
- `staging-smoke.mjs`: 21 проверка прошла на локальном HTTP mock (не на настоящем сайте): страницы, noindex, canonical, sitemap host, robots, публичные API и защита административных endpoints.
- 121 TS/TSX файл магазина разобран установленным TypeScript parser без синтаксических ошибок.
- `database-url.ts`: три проверки абсолютного/относительного SQLite URL и отказа от PostgreSQL URL прошли.

Не выполнены: `npm ci`/`prisma generate`/`prisma validate`/ESLint/`next build` для магазина и end-to-end запуск `staging-integration-smoke.ts` против реального staging RuCRM. В этой среде зависимости магазина отсутствуют, а отдельные staging-сервисы и производственная SQLite-БД не предоставлены. Локальный mock smoke не является подтверждением доступности настоящего приложения.
