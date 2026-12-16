import cors from "@fastify/cors";
import Fastify from "fastify";
import type { Env } from "./env.ts";
import { loadEnv } from "./env.ts";
import { AblyLobbyEvents, AblyMatchEvents } from "./lib/ably.ts";
import { prisma } from "./lib/prisma.ts";
import { registerLobbyRoutes } from "./modules/lobby/lobby.controller.ts";
import { PrismaLobbyRepository } from "./modules/lobby/lobby.repository.ts";
import { LobbyService } from "./modules/lobby/lobby.service.ts";
import { registerMatchRoutes } from "./modules/match/match.controller.ts";
import { PrismaMatchRepository } from "./modules/match/match.repository.ts";
import { MatchService } from "./modules/match/match.service.ts";

export async function buildApp(env: Env = loadEnv()) {
  const app = Fastify({ logger: true });

  await app.register(cors, { origin: env.WEB_ORIGIN });

  if (env.ABLY_API_KEY === "your-app-id.key-id:your-key-secret") {
    app.log.warn(
      "ABLY_API_KEY is still the example value. Writes succeed, but realtime updates stay offline until you set a real root key.",
    );
  }

  const lobbyEvents = new AblyLobbyEvents(env.ABLY_API_KEY);
  const matchEvents = new AblyMatchEvents(env.ABLY_API_KEY);
  const lobbyRepository = new PrismaLobbyRepository(prisma);
  const log = {
    error(context: unknown, message: string) {
      app.log.error({ err: context }, message);
    },
  };

  const lobbyService = new LobbyService(lobbyRepository, lobbyEvents, log);
  const matchService = new MatchService(
    new PrismaMatchRepository(prisma),
    lobbyRepository,
    matchEvents,
    lobbyEvents,
    log,
  );

  app.get("/api/health", async () => ({ ok: true }));
  registerLobbyRoutes(app, lobbyService, matchService);
  registerMatchRoutes(app, matchService);

  return app;
}

const app = await buildApp();
await app.ready();

export { app };

// Vercel only accepts a Node request function or an http.Server.
// The Fastify instance has listen(), but it is not that server.
export default app.server;
