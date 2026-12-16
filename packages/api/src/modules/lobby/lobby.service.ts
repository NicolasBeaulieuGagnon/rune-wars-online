import { randomInt } from "node:crypto";
import {
  MAX_PLAYERS,
  canJoinLobby,
  closesLobby,
  generateLobbyCode,
  nextOpenSeat,
  normalizeLobbyCode,
  type CharacterId,
  type Lobby,
  type LobbySession,
} from "@rune-wars/shared";
import {
  DisplayNameTakenError,
  LobbyCodeTakenError,
  LobbyFullError,
  LobbyMatchInProgressError,
  LobbyNotFoundError,
  PlayerNotSeatedError,
} from "./lobby.errors.ts";

export interface CreateLobbyInput {
  code: string;
  maxPlayers: number;
  displayName: string;
  seat: number;
}

export type LeaveLobbyResult =
  | { closed: true; lobby: null }
  | { closed: false; lobby: Lobby };

export interface LobbyRepository {
  createLobby(input: CreateLobbyInput): Promise<LobbySession>;
  findByCode(code: string): Promise<Lobby | null>;
  addPlayer(
    code: string,
    displayName: string,
    chooseSeat: (lobby: Lobby) => number,
  ): Promise<LobbySession>;
  removePlayer(
    code: string,
    playerId: string,
    decide: (lobby: Lobby) => "close" | "keep",
  ): Promise<LeaveLobbyResult>;
  setLockedIn(code: string, playerId: string): Promise<Lobby>;
  setCharacterId(code: string, playerId: string, characterId: CharacterId): Promise<Lobby>;
}

export interface RealtimeTokenRequest {
  keyName: string;
  nonce: string;
  mac: string;
  timestamp: number;
  capability: string;
  clientId?: string;
  ttl?: number;
}

export interface LobbyEvents {
  publishVersion(code: string, version: number): Promise<void>;
  createSubscribeToken(code: string): Promise<RealtimeTokenRequest>;
}

export interface Log {
  error(context: unknown, message: string): void;
}

const CODE_ATTEMPTS = 5;

export class LobbyService {
  constructor(
    private readonly repository: LobbyRepository,
    private readonly events: LobbyEvents,
    private readonly log: Log,
  ) {}

  async createLobby(displayName: string): Promise<LobbySession> {
    for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt += 1) {
      const code = generateLobbyCode((upperBound) => randomInt(upperBound));
      try {
        const created = await this.repository.createLobby({
          code,
          maxPlayers: MAX_PLAYERS,
          displayName,
          seat: 0,
        });
        await this.publish(created.lobby);
        return created;
      } catch (error) {
        if (error instanceof LobbyCodeTakenError) continue;
        throw error;
      }
    }
    throw new Error("Could not allocate a lobby code");
  }

  async joinLobby(rawCode: string, displayName: string): Promise<LobbySession> {
    const code = normalizeLobbyCode(rawCode);
    const joined = await this.repository.addPlayer(code, displayName, (lobby) => {
      if (lobby.status !== "waiting") throw new LobbyMatchInProgressError();
      return chooseSeat(lobby, displayName);
    });
    await this.publish(joined.lobby);
    return joined;
  }

  async leaveLobby(rawCode: string, playerId: string): Promise<LeaveLobbyResult> {
    const result = await this.repository.removePlayer(normalizeLobbyCode(rawCode), playerId, (lobby) => {
      if (!lobby.players.some((player) => player.id === playerId)) {
        throw new PlayerNotSeatedError();
      }
      if (lobby.status !== "waiting") throw new LobbyMatchInProgressError();
      return closesLobby(lobby.players.length) ? "close" : "keep";
    });
    if (!result.closed) await this.publish(result.lobby);
    return result;
  }

  async lockIn(rawCode: string, playerId: string): Promise<Lobby> {
    const lobby = await this.repository.setLockedIn(normalizeLobbyCode(rawCode), playerId);
    await this.publish(lobby);
    return lobby;
  }

  async selectCharacter(
    rawCode: string,
    playerId: string,
    characterId: CharacterId,
  ): Promise<Lobby> {
    const lobby = await this.repository.setCharacterId(
      normalizeLobbyCode(rawCode),
      playerId,
      characterId,
    );
    await this.publish(lobby);
    return lobby;
  }

  async getLobby(rawCode: string): Promise<Lobby> {
    const lobby = await this.repository.findByCode(normalizeLobbyCode(rawCode));
    if (!lobby) throw new LobbyNotFoundError();
    return lobby;
  }

  async issueSubscribeToken(rawCode: string): Promise<RealtimeTokenRequest> {
    const code = normalizeLobbyCode(rawCode);
    const lobby = await this.repository.findByCode(code);
    if (!lobby) throw new LobbyNotFoundError();
    return this.events.createSubscribeToken(code);
  }

  /** The row is already committed. A missed publish must not fail the write. */
  private async publish(lobby: Lobby): Promise<void> {
    try {
      await this.events.publishVersion(lobby.code, lobby.version);
    } catch (error) {
      this.log.error(error, "Failed to publish lobby version");
    }
  }
}

function chooseSeat(lobby: Lobby, displayName: string): number {
  const taken = lobby.players.some(
    (player) => player.displayName.toLowerCase() === displayName.toLowerCase(),
  );
  if (taken) throw new DisplayNameTakenError();
  if (!canJoinLobby(lobby.players.length, lobby.maxPlayers)) {
    throw new LobbyFullError();
  }
  const seat = nextOpenSeat(
    lobby.players.map((player) => player.seat),
    lobby.maxPlayers,
  );
  if (seat === null) throw new LobbyFullError();
  return seat;
}
