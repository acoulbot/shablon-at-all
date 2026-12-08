# CloudStuff — единый репозиторий магазина и CRM

В одном репозитории находятся два независимых сервиса:

- **CloudStuff Store** — Next.js 16 / React 19 / TypeScript / Prisma 7 / SQLite. Исходники магазина находятся в корне репозитория, команда `npm start` запускает витрину.
- **RuCRM** — самостоятельное Node.js-приложение в `crm/`, отдельная БД и отдельный HTTP-процесс. В production требуется Node.js 22+.

## Установка

Требуется Node.js 22 LTS и npm.

```bash
cp .env.example .env
cp crm/.env.example crm/.env
# Отредактировать оба env-файла и задать уникальные секреты
npm ci
npx prisma validate
npm run build
npm run crm:check
```

Локальный запуск двух сервисов в отдельных терминалах:

```bash
npm run dev
# В другом терминале
npm run crm:dev
```

Магазин по умолчанию доступен на `http://localhost:3000`, CRM — на `http://localhost:3100`.

## Production

Для двух процессов используется `ecosystem.config.cjs`. PM2 должен запускать обе службы через Node.js 22+. Перед запуском задайте корневой `.env` и `crm/.env`, затем выполните миграции, сборку и `pm2 startOrReload ecosystem.config.cjs --update-env`. Подробная инструкция обновления существующего сервера — `deploy/UPDATE.md`.

## Интеграция магазина и CRM

CloudStuff записывает заказ/заявку и задания доставки в outbox в одной транзакции. Далее отдельные каналы отправляют email администрации и подписанный HMAC webhook в CRM. CRM дедуплицирует события по `event_id`, создаёт заказ для `order.created` и входящее обращение для быстрого заказа/обратного звонка. Таймер `deploy/cloudstuff-outbox.timer` повторно обрабатывает неудачные доставки.

## Данные и секреты

Не коммитьте `.env`, SQLite-файлы, `crm/data/`, резервные копии и `public/uploads/`. Они не входят в релизный архив. При обновлении существующего магазина сохраните реальный `DATABASE_URL`, файл БД, загрузки и CRM data. Не выполняйте `prisma migrate reset` или `npm run seed` на production.

## Структура

```text
.
├── src/                    # Next.js магазин, API и админка
├── public/                 # Статика и каталог uploads
├── prisma/                 # Схема и миграции магазина
├── crm/                    # Самостоятельная RuCRM
├── docs/                   # Аудиты и документация реализации
├── deploy/                 # PM2/системные и Nginx-инструкции
├── ecosystem.config.cjs    # Два процесса PM2
├── package.json            # Команды магазина и CRM
└── .env.example            # Пример конфигурации магазина
```
