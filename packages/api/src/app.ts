import cors from "@fastify/cors";
import Fastify from "fastify";
import type { Env } from "./env.ts";
import { loadEnv } from "./env.ts";
import { AblyLobbyEvents } from "./lib/ably.ts";
import { prisma } from "./lib/prisma.ts";
import { registerLobbyRoutes } from "./modules/lobby/lobby.controller.ts";
import { PrismaLobbyRepository } from "./modules/lobby/lobby.repository.ts";
import { LobbyService } from "./modules/lobby/lobby.service.ts";

export async function buildApp(env: Env = loadEnv()) {
  const app = Fastify({ logger: true });

  await app.register(cors, { origin: env.WEB_ORIGIN });

  if (env.ABLY_API_KEY === "your-app-id.key-id:your-key-secret") {
    app.log.warn(
      "ABLY_API_KEY is still the example value. Lobby writes succeed, but seat updates stay offline until you set a real root key.",
    );
  }

  const service = new LobbyService(
    new PrismaLobbyRepository(prisma),
    new AblyLobbyEvents(env.ABLY_API_KEY),
    {
      error(context, message) {
        app.log.error({ err: context }, message);
      },
    },
  );

  app.get("/api/health", async () => ({ ok: true }));
  registerLobbyRoutes(app, service);

  return app;
}
