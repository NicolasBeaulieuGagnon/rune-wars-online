import { Prisma, type PrismaClient } from "@prisma/client";
import type { Lobby, LobbySession } from "@rune-wars/shared";
import {
  DisplayNameTakenError,
  LobbyCodeTakenError,
  LobbyFullError,
  LobbyNotFoundError,
  PlayerNotSeatedError,
} from "./lobby.errors.ts";
import type { CreateLobbyInput, LeaveLobbyResult, LobbyRepository } from "./lobby.service.ts";

type LobbyRow = Prisma.LobbyGetPayload<{ include: { players: true } }>;

const lobbyInclude = { players: { orderBy: { seat: "asc" as const } } };

export class PrismaLobbyRepository implements LobbyRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async createLobby(input: CreateLobbyInput): Promise<LobbySession> {
    try {
      const row = await this.prisma.lobby.create({
        data: {
          code: input.code,
          maxPlayers: input.maxPlayers,
          players: {
            create: {
              displayName: input.displayName,
              seat: input.seat,
            },
          },
        },
        include: lobbyInclude,
      });
      return toSession(row);
    } catch (error) {
      if (isCodeCollision(error)) throw new LobbyCodeTakenError();
      throw error;
    }
  }

  async findByCode(code: string): Promise<Lobby | null> {
    const row = await this.prisma.lobby.findUnique({
      where: { code },
      include: lobbyInclude,
    });
    return row ? toLobby(row) : null;
  }

  async addPlayer(
    code: string,
    displayName: string,
    chooseSeat: (lobby: Lobby) => number,
  ): Promise<LobbySession> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT "id" FROM "Lobby" WHERE "code" = ${code} FOR UPDATE`,
        );
        const lobbyId = locked[0]?.id;
        if (!lobbyId) throw new LobbyNotFoundError();

        const current = await tx.lobby.findUniqueOrThrow({
          where: { id: lobbyId },
          include: lobbyInclude,
        });
        const seat = chooseSeat(toLobby(current));
        const player = await tx.player.create({
          data: { lobbyId, displayName, seat },
        });
        const updated = await tx.lobby.update({
          where: { id: lobbyId },
          data: { version: { increment: 1 } },
          include: lobbyInclude,
        });
        return {
          lobby: toLobby(updated),
          player: {
            id: player.id,
            displayName: player.displayName,
            seat: player.seat,
          },
        };
      });
    } catch (error) {
      if (isUniqueViolation(error, "displayName")) throw new DisplayNameTakenError();
      if (isUniqueViolation(error, "seat")) throw new LobbyFullError();
      throw error;
    }
  }

  async removePlayer(
    code: string,
    playerId: string,
    decide: (lobby: Lobby) => "close" | "keep",
  ): Promise<LeaveLobbyResult> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "Lobby" WHERE "code" = ${code} FOR UPDATE`,
      );
      const lobbyId = locked[0]?.id;
      if (!lobbyId) throw new LobbyNotFoundError();

      const current = await tx.lobby.findUniqueOrThrow({
        where: { id: lobbyId },
        include: lobbyInclude,
      });
      const decision = decide(toLobby(current));
      if (decision === "close") {
        await tx.lobby.delete({ where: { id: lobbyId } });
        return { closed: true, lobby: null };
      }

      const removed = await tx.player.deleteMany({ where: { id: playerId, lobbyId } });
      if (removed.count !== 1) throw new PlayerNotSeatedError();
      const updated = await tx.lobby.update({
        where: { id: lobbyId },
        data: { version: { increment: 1 } },
        include: lobbyInclude,
      });
      return { closed: false, lobby: toLobby(updated) };
    });
  }
}

function toSession(row: LobbyRow): LobbySession {
  const lobby = toLobby(row);
  const player = lobby.players[0];
  if (!player) throw new Error("Lobby was created without a host");
  return { lobby, player };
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

function isCodeCollision(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function isUniqueViolation(error: unknown, field: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
    return false;
  }
  const target = error.meta?.target;
  const fields = Array.isArray(target) ? target.map(String) : typeof target === "string" ? [target] : [];
  return fields.some((name) => name.includes(field));
}
