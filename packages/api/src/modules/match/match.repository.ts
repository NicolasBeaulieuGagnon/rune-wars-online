import { Prisma, type PrismaClient } from "@prisma/client";
import type { Lobby, MatchState } from "@rune-wars/shared";
import { LobbyNotFoundError } from "../lobby/lobby.errors.ts";
import { MatchAlreadyStartedError, MatchNotFoundError } from "./match.errors.ts";
import { parseMatchState, type MatchRecord, type MatchRepository } from "./match.service.ts";

type LobbyRow = Prisma.LobbyGetPayload<{ include: { players: true } }>;

const lobbyInclude = { players: { orderBy: { seat: "asc" as const } } };

export class PrismaMatchRepository implements MatchRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findByLobbyCode(code: string): Promise<MatchRecord | null> {
    const lobby = await this.prisma.lobby.findUnique({
      where: { code },
      include: { match: true },
    });
    if (!lobby?.match) return null;
    return toRecord(lobby.code, lobby.match);
  }

  async startMatch(
    code: string,
    decide: (lobby: Lobby) => MatchState,
  ): Promise<{ lobby: Lobby; match: MatchRecord }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT "id" FROM "Lobby" WHERE "code" = ${code} FOR UPDATE`,
        );
        const lobbyId = locked[0]?.id;
        if (!lobbyId) throw new LobbyNotFoundError();

        const current = await tx.lobby.findUniqueOrThrow({
          where: { id: lobbyId },
          include: { ...lobbyInclude, match: true },
        });
        if (current.match) throw new MatchAlreadyStartedError();

        const state = decide(toLobby(current));
        const match = await tx.match.create({
          data: {
            lobbyId,
            state,
          },
        });
        const lobby = await tx.lobby.update({
          where: { id: lobbyId },
          data: {
            status: "in_match",
            version: { increment: 1 },
          },
          include: lobbyInclude,
        });

        return {
          lobby: toLobby(lobby),
          match: toRecord(lobby.code, match),
        };
      });
    } catch (error) {
      if (isUniqueViolation(error, "lobbyId")) throw new MatchAlreadyStartedError();
      throw error;
    }
  }

  async saveAction(
    code: string,
    apply: (current: MatchRecord) => MatchState,
  ): Promise<MatchRecord> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "Lobby" WHERE "code" = ${code} FOR UPDATE`,
      );
      const lobbyId = locked[0]?.id;
      if (!lobbyId) throw new MatchNotFoundError();

      const lobby = await tx.lobby.findUniqueOrThrow({
        where: { id: lobbyId },
        include: { match: true },
      });
      if (!lobby.match) throw new MatchNotFoundError();

      const current = toRecord(lobby.code, lobby.match);
      const nextState = apply(current);
      const updated = await tx.match.update({
        where: { id: lobby.match.id },
        data: {
          state: nextState,
          version: { increment: 1 },
        },
      });
      return toRecord(lobby.code, updated);
    });
  }
}

function toRecord(
  lobbyCode: string,
  row: { id: string; version: number; state: Prisma.JsonValue },
): MatchRecord {
  return {
    id: row.id,
    lobbyCode,
    version: row.version,
    state: parseMatchState(row.state),
  };
}

function toLobby(row: LobbyRow): Lobby {
  return {
    id: row.id,
    code: row.code,
    version: row.version,
    status: row.status,
    maxPlayers: row.maxPlayers,
    players: row.players.map((player) => ({
      id: player.id,
      displayName: player.displayName,
      seat: player.seat,
    })),
  };
}

function isUniqueViolation(error: unknown, field: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
    return false;
  }
  const target = error.meta?.target;
  const fields = Array.isArray(target) ? target.map(String) : typeof target === "string" ? [target] : [];
  return fields.some((name) => name.includes(field));
}
