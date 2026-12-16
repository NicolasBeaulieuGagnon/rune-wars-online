# Rune Wars Online

Browser-based four-player tactics. This slice covers the lobby and the first playable Crossroads Arena match.

Writes go to PostgreSQL. After a successful write the API publishes `{ version }` on Ably (`lobby:{code}` or `match:{code}`). Subscribed browsers refetch. The Ably root key stays on the server. Clients get a subscribe-only token for that one channel.

Cards, classes, and multi-round scoring are left for later. Empty seats fill with bots when the host starts.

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

Open http://localhost:5173 in up to four tabs. Create a lobby in the first. Join with the code in the others. The host can start at any time — open seats become Rook (Brawler), Vesper (Warden), and Sable (Trickster) until the arena has four fighters.

`npm test` runs the pure rules and the in-memory lobby/match services.

## Crossroads Arena

- 7×7 board, corner spawns, 3 HP, center Crown
- Simultaneous planning: each survivor queues up to two actions (one per beat), then Lock In
- 60s planning for rounds 1–2, 5 minutes thereafter; resolve early when everyone locks, or on timeout (empty slots = Pass)
- Resolution reveals plans, then Beat 1 then Beat 2, each as Disruption → Movement → Enhancers → Damage → Specials (Push / Move / Attack live today; Enhancers and Specials are empty slots)
- Claim the Crown by finishing a planning round on it; stay through both beats of the next round to win
- Last fighter standing wins; simultaneous wipe → draw
- Server owns deadlines, sealed plans, and resolution (all-ready and timeout race to a single commit), then publishes

## Layout

- `packages/web` — React menus, match controls, Phaser board
- `packages/api` — Fastify controllers, lobby/match services, Prisma repositories
- `packages/shared` — Zod schemas, inferred types, and dependency-free rules
