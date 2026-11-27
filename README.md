# Rune Wars Online

Browser-based four-player tactics. This slice covers the lobby and the first playable Crossroads Arena match.

Writes go to PostgreSQL. After a successful write the API publishes `{ version }` on Ably (`lobby:{code}` or `match:{code}`). Subscribed browsers refetch. The Ably root key stays on the server. Clients get a subscribe-only token for that one channel.

Cards, classes, bots, and multi-round scoring are left for later.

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

Open http://localhost:5173 in up to four tabs. Create a lobby in the first. Join with the code in the others. The host starts the match when at least two fighters are seated.

`npm test` runs the pure rules and the in-memory lobby/match services.

## Crossroads Arena

- 7×7 board, corner spawns, 6 HP, center Crown
- Two actions per turn: move, push, attack, or end early
- Claim the Crown by starting a turn on it; hold it through your next turn start to win
- Last fighter standing also wins
- Server validates every action, saves state + version in one transaction, then publishes

## Layout

- `packages/web` — React menus, match controls, Phaser board
- `packages/api` — Fastify controllers, lobby/match services, Prisma repositories
- `packages/shared` — Zod schemas, inferred types, and dependency-free rules
