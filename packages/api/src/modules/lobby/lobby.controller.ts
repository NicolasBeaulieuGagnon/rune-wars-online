import {
  allPlayersLocked,
  codeParamsSchema,
  createLobbyBodySchema,
  joinLobbyBodySchema,
  leaveLobbyBodySchema,
  leaveLobbyResultSchema,
  lobbySchema,
  lobbySessionSchema,
  selectCharacterBodySchema,
  startMatchBodySchema,
} from "@rune-wars/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { ZodError } from "zod";
import type { MatchService } from "../match/match.service.ts";
import {
  DisplayNameTakenError,
  LobbyFullError,
  LobbyMatchInProgressError,
  LobbyNotFoundError,
  PlayerNotSeatedError,
} from "./lobby.errors.ts";
import type { LobbyService } from "./lobby.service.ts";

export function registerLobbyRoutes(
  app: FastifyInstance,
  service: LobbyService,
  matches: MatchService,
): void {
  app.post("/api/lobbies", async (request, reply) => {
    const body = readBody(reply, createLobbyBodySchema.safeParse(request.body));
    if (!body) return;
    try {
      const session = await service.createLobby(body.displayName);
      return reply.code(201).send(lobbySessionSchema.parse(session));
    } catch (error) {
      if (sendLobbyError(reply, error)) return;
      throw error;
    }
  });

  app.post("/api/lobbies/join", async (request, reply) => {
    const body = readBody(reply, joinLobbyBodySchema.safeParse(request.body));
    if (!body) return;
    try {
      const session = await service.joinLobby(body.code, body.displayName);
      return reply.send(lobbySessionSchema.parse(session));
    } catch (error) {
      if (sendLobbyError(reply, error)) return;
      throw error;
    }
  });

  app.post("/api/lobbies/:code/leave", async (request, reply) => {
    const params = readBody(reply, codeParamsSchema.safeParse(request.params));
    if (!params) return;
    const body = readBody(reply, leaveLobbyBodySchema.safeParse(request.body));
    if (!body) return;
    try {
      const result = await service.leaveLobby(params.code, body.playerId);
      return reply.send(leaveLobbyResultSchema.parse(result));
    } catch (error) {
      if (sendLobbyError(reply, error)) return;
      throw error;
    }
  });

  app.post("/api/lobbies/:code/character", async (request, reply) => {
    const params = readBody(reply, codeParamsSchema.safeParse(request.params));
    if (!params) return;
    const body = readBody(reply, selectCharacterBodySchema.safeParse(request.body));
    if (!body) return;
    try {
      const lobby = await service.selectCharacter(params.code, body.playerId, body.characterId);
      return reply.send(lobbySchema.parse(lobby));
    } catch (error) {
      if (sendLobbyError(reply, error)) return;
      throw error;
    }
  });

  app.post("/api/lobbies/:code/lock", async (request, reply) => {
    const params = readBody(reply, codeParamsSchema.safeParse(request.params));
    if (!params) return;
    const body = readBody(reply, startMatchBodySchema.safeParse(request.body));
    if (!body) return;
    try {
      const locked = await service.lockIn(params.code, body.playerId);
      if (locked.status === "waiting" && allPlayersLocked(locked.players)) {
        await matches.startWhenReady(params.code);
      }
      const lobby = await service.getLobby(params.code);
      return reply.send(lobbySchema.parse(lobby));
    } catch (error) {
      if (sendLobbyError(reply, error)) return;
      throw error;
    }
  });

  app.get("/api/lobbies/:code", async (request, reply) => {
    const params = readBody(reply, codeParamsSchema.safeParse(request.params));
    if (!params) return;
    try {
      const lobby = await service.getLobby(params.code);
      return reply.send(lobbySchema.parse(lobby));
    } catch (error) {
      if (sendLobbyError(reply, error)) return;
      throw error;
    }
  });

  app.get("/api/lobbies/:code/token", async (request, reply) => {
    const params = readBody(reply, codeParamsSchema.safeParse(request.params));
    if (!params) return;
    try {
      return reply.send(await service.issueSubscribeToken(params.code));
    } catch (error) {
      if (sendLobbyError(reply, error)) return;
      request.log.error({ err: error }, "Could not issue a realtime token");
      return reply.code(502).send({ error: "Could not issue a realtime token" });
    }
  });
}

function readBody<T>(
  reply: FastifyReply,
  parsed: { success: true; data: T } | { success: false; error: ZodError },
): T | null {
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
  void reply.code(400).send({
    error: issues[0]?.message ?? "Invalid request",
    issues,
  });
  return null;
}

function sendLobbyError(reply: FastifyReply, error: unknown): boolean {
  if (error instanceof LobbyNotFoundError || error instanceof PlayerNotSeatedError) {
    void reply.code(404).send({ error: error.message });
    return true;
  }
  if (
    error instanceof LobbyFullError ||
    error instanceof DisplayNameTakenError ||
    error instanceof LobbyMatchInProgressError
  ) {
    void reply.code(409).send({ error: error.message });
    return true;
  }
  return false;
}
