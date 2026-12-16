import { Prisma, type PrismaClient } from "@prisma/client";
import {
  botStyleFromPlayerId,
  isCharacterId,
  type CharacterId,
  type Lobby,
  type MatchState,
} from "@rune-wars/shared";
import { LobbyNotFoundError } from "../lobby/lobby.errors.ts";
import {
  MatchAlreadyStartedError,
  MatchNotFoundError,
  MatchPlayerNotSeatedError,
  MatchStillRunningError,
} from "./match.errors.ts";
import {
  parseMatchState,
  type MatchRecord,
  type MatchRepository,
  type SeatedBot,
} from "./match.service.ts";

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
    decide: (lobby: Lobby) => { state: MatchState; bots: SeatedBot[] },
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

        const { state, bots } = decide(toLobby(current));
        if (bots.length > 0) {
          await tx.player.createMany({
            data: bots.map((bot) => ({
              id: bot.id,
              lobbyId,
              displayName: bot.displayName,
              seat: bot.seat,
            })),
          });
        }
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

  async mutate(
    code: string,
    apply: (current: MatchRecord) => MatchState,
  ): Promise<{ match: MatchRecord; changed: boolean }> {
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
      if (nextState === current.state) {
        return { match: current, changed: false };
      }

      const updated = await tx.match.update({
        where: { id: lobby.match.id },
        data: {
          state: nextState,
          version: { increment: 1 },
        },
      });
      return { match: toRecord(lobby.code, updated), changed: true };
    });
  }

  async returnToLobby(code: string, playerId: string): Promise<Lobby> {
    return this.prisma.$transaction(async (tx) => {
      const current = await lockLobby(tx, code);
      assertSeated(current, playerId);
      if (!current.match) {
        if (current.status === "waiting") return toLobby(current);
        throw new MatchNotFoundError();
      }
      if (parseMatchState(current.match.state).status !== "finished") {
        throw new MatchStillRunningError();
      }
      await clearFinishedMatch(tx, current.id);
      const lobby = await tx.lobby.update({
        where: { id: current.id },
        data: { status: "waiting", version: { increment: 1 } },
        include: lobbyInclude,
      });
      return toLobby(lobby);
    });
  }

  async rematch(
    code: string,
    playerId: string,
    decide: (lobby: Lobby) => { state: MatchState; bots: SeatedBot[] },
  ): Promise<{ lobby: Lobby; match: MatchRecord }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const current = await lockLobby(tx, code);
        assertSeated(current, playerId);
        if (current.match) {
          if (parseMatchState(current.match.state).status !== "finished") {
            throw new MatchStillRunningError();
          }
          await clearFinishedMatch(tx, current.id);
        } else if (current.status !== "waiting") {
          throw new MatchNotFoundError();
        }

        const refreshed = await tx.lobby.findUniqueOrThrow({
          where: { id: current.id },
          include: lobbyInclude,
        });
        const { state, bots } = decide(toLobby(refreshed));
        if (bots.length > 0) {
          await tx.player.createMany({
            data: bots.map((bot) => ({
              id: bot.id,
              lobbyId: current.id,
              displayName: bot.displayName,
              seat: bot.seat,
            })),
          });
        }
        const match = await tx.match.create({
          data: { lobbyId: current.id, state },
        });
        const lobby = await tx.lobby.update({
          where: { id: current.id },
          data: { status: "in_match", version: { increment: 1 } },
          include: lobbyInclude,
        });
        return { lobby: toLobby(lobby), match: toRecord(lobby.code, match) };
      });
    } catch (error) {
      if (isUniqueViolation(error, "lobbyId")) throw new MatchAlreadyStartedError();
      throw error;
    }
  }
}

type Tx = Prisma.TransactionClient;

async function lockLobby(tx: Tx, code: string) {
  const locked = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT "id" FROM "Lobby" WHERE "code" = ${code} FOR UPDATE`,
  );
  const lobbyId = locked[0]?.id;
  if (!lobbyId) throw new LobbyNotFoundError();
  return tx.lobby.findUniqueOrThrow({
    where: { id: lobbyId },
    include: { ...lobbyInclude, match: true },
  });
}

function assertSeated(lobby: { players: Array<{ id: string }> }, playerId: string): void {
  if (!lobby.players.some((player) => player.id === playerId)) {
    throw new MatchPlayerNotSeatedError();
  }
}

async function clearFinishedMatch(tx: Tx, lobbyId: string): Promise<void> {
  await tx.match.delete({ where: { lobbyId } });
  await tx.player.deleteMany({
    where: { lobbyId, id: { startsWith: "bot:" } },
  });
  await tx.player.updateMany({
    where: { lobbyId },
    data: { lockedIn: false },
  });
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
      lockedIn: player.lockedIn,
      characterId: readCharacterId(player.characterId),
      botStyle: botStyleFromPlayerId(player.id),
    })),
  };
}

function readCharacterId(value: string | null | undefined): CharacterId {
  return value && isCharacterId(value) ? value : "farmer";
}

function isUniqueViolation(error: unknown, field: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
    return false;
  }
  const target = error.meta?.target;
  const fields = Array.isArray(target) ? target.map(String) : typeof target === "string" ? [target] : [];
  return fields.some((name) => name.includes(field));
}
