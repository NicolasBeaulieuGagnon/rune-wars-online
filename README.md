# Rune Wars Online

Browser-based four-player tactics. This slice creates a lobby, joins it by code, and updates the seat list.

Writes go to PostgreSQL. After a successful write the API publishes `{ version }` on the Ably channel `lobby:{code}`. Subscribed browsers refetch the lobby. The Ably root key stays on the server. Clients get a subscribe-only token for that one channel.

Combat, drafting, and matchmaking are left for later.

## Setup

Node.js 20+, Docker, and an [Ably](https://ably.com) root API key (`appId.keyId:secret`).

```bash
cp .env.example packages/api/.env
```

Set `ABLY_API_KEY` in `packages/api/.env`.

```bash
docker compose up -d
npm install
npm run db:migrate
npm run dev
```

Open http://localhost:5173 in two tabs. Create a lobby in the first. Join with the code in the second. The first tab's seat list updates when the publish arrives.

`npm test` runs the pure rules and the in-memory lobby service.

## Layout

- `packages/web` — React menus and cards, Phaser board placeholder
- `packages/api` — Fastify controllers, lobby service, Prisma repository
- `packages/shared` — Zod schemas, inferred types, and dependency-free rules
