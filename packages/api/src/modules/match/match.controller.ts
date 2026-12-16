import {
  codeParamsSchema,
  getMatchQuerySchema,
  lobbySchema,
  lockPlanBodySchema,
  matchSchema,
  savePlanBodySchema,
  startMatchBodySchema,
} from "@rune-wars/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { ZodError } from "zod";
import { LobbyNotFoundError } from "../lobby/lobby.errors.ts";
import {
  IllegalMatchActionError,
  LobbyNotWaitingError,
  MatchAlreadyStartedError,
  MatchNotFoundError,
  MatchPlayerNotSeatedError,
  MatchStillRunningError,
  NotEnoughPlayersError,
  NotHostError,
} from "./match.errors.ts";
import type { MatchService } from "./match.service.ts";

export function registerMatchRoutes(app: FastifyInstance, service: MatchService): void {
  app.post("/api/lobbies/:code/start", async (request, reply) => {
    const params = readBody(reply, codeParamsSchema.safeParse(request.params));
    if (!params) return;
    const body = readBody(reply, startMatchBodySchema.safeParse(request.body));
    if (!body) return;
    try {
      const match = await service.startMatch(params.code, body.playerId);
      return reply.code(201).send(matchSchema.parse(match));
    } catch (error) {
      if (sendMatchError(reply, error)) return;
      throw error;
    }
  });

  app.get("/api/lobbies/:code/match", async (request, reply) => {
    const params = readBody(reply, codeParamsSchema.safeParse(request.params));
    if (!params) return;
    const query = readBody(reply, getMatchQuerySchema.safeParse(request.query));
    if (!query) return;
    try {
      const match = await service.getMatch(params.code, query.playerId);
      return reply.send(matchSchema.parse(match));
    } catch (error) {
      if (sendMatchError(reply, error)) return;
      throw error;
    }
  });

  app.put("/api/lobbies/:code/match/plan", async (request, reply) => {
    const params = readBody(reply, codeParamsSchema.safeParse(request.params));
    if (!params) return;
    const body = readBody(reply, savePlanBodySchema.safeParse(request.body));
    if (!body) return;
    try {
      const match = await service.savePlan(params.code, body.playerId, {
        beat1: body.beat1,
        beat2: body.beat2,
      });
      return reply.send(matchSchema.parse(match));
    } catch (error) {
      if (sendMatchError(reply, error)) return;
      throw error;
    }
  });

  app.post("/api/lobbies/:code/match/lock", async (request, reply) => {
    const params = readBody(reply, codeParamsSchema.safeParse(request.params));
    if (!params) return;
    const body = readBody(reply, lockPlanBodySchema.safeParse(request.body));
    if (!body) return;
    try {
      const match = await service.lockPlan(params.code, body.playerId);
      return reply.send(matchSchema.parse(match));
    } catch (error) {
      if (sendMatchError(reply, error)) return;
      throw error;
    }
  });

  app.post("/api/lobbies/:code/return", async (request, reply) => {
    const params = readBody(reply, codeParamsSchema.safeParse(request.params));
    if (!params) return;
    const body = readBody(reply, startMatchBodySchema.safeParse(request.body));
    if (!body) return;
    try {
      const lobby = await service.returnToLobby(params.code, body.playerId);
      return reply.send(lobbySchema.parse(lobby));
    } catch (error) {
      if (sendMatchError(reply, error)) return;
      throw error;
    }
  });

  app.post("/api/lobbies/:code/rematch", async (request, reply) => {
    const params = readBody(reply, codeParamsSchema.safeParse(request.params));
    if (!params) return;
    const body = readBody(reply, startMatchBodySchema.safeParse(request.body));
    if (!body) return;
    try {
      const match = await service.rematch(params.code, body.playerId);
      return reply.code(201).send(matchSchema.parse(match));
    } catch (error) {
      if (sendMatchError(reply, error)) return;
      throw error;
    }
  });

  app.get("/api/lobbies/:code/match/token", async (request, reply) => {
    const params = readBody(reply, codeParamsSchema.safeParse(request.params));
    if (!params) return;
    try {
      return reply.send(await service.issueSubscribeToken(params.code));
    } catch (error) {
      if (sendMatchError(reply, error)) return;
      request.log.error({ err: error }, "Could not issue a match realtime token");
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

function sendMatchError(reply: FastifyReply, error: unknown): boolean {
  if (
    error instanceof MatchNotFoundError ||
    error instanceof LobbyNotFoundError ||
    error instanceof MatchPlayerNotSeatedError
  ) {
    void reply.code(404).send({ error: error.message });
    return true;
  }
  if (
    error instanceof NotHostError ||
    error instanceof NotEnoughPlayersError ||
    error instanceof LobbyNotWaitingError ||
    error instanceof MatchAlreadyStartedError ||
    error instanceof MatchStillRunningError ||
    error instanceof IllegalMatchActionError
  ) {
    void reply.code(409).send({ error: error.message });
    return true;
  }
  return false;
}
