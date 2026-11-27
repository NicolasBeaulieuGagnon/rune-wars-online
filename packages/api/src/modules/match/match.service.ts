import { randomInt } from "node:crypto";
import {
  MatchRulesError,
  applyMatchAction,
  canStartMatch,
  createMatchState,
  matchStateSchema,
  normalizeLobbyCode,
  type Lobby,
  type Match,
  type MatchAction,
  type MatchState,
} from "@rune-wars/shared";
import { LobbyNotFoundError } from "../lobby/lobby.errors.ts";
import {
  IllegalMatchActionError,
  LobbyNotWaitingError,
  MatchAlreadyStartedError,
  MatchNotFoundError,
  MatchPlayerNotSeatedError,
  NotEnoughPlayersError,
  NotHostError,
} from "./match.errors.ts";

export interface MatchRecord {
  id: string;
  lobbyCode: string;
  version: number;
  state: MatchState;
}

export interface MatchRepository {
  findByLobbyCode(code: string): Promise<MatchRecord | null>;
  startMatch(
    code: string,
    decide: (lobby: Lobby) => MatchState,
  ): Promise<{ lobby: Lobby; match: MatchRecord }>;
  saveAction(
    code: string,
    apply: (current: MatchRecord) => MatchState,
  ): Promise<MatchRecord>;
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

export interface MatchEvents {
  publishVersion(code: string, version: number): Promise<void>;
  createSubscribeToken(code: string): Promise<RealtimeTokenRequest>;
}

export interface LobbyReader {
  findByCode(code: string): Promise<Lobby | null>;
}

export interface LobbyEvents {
  publishVersion(code: string, version: number): Promise<void>;
}

export interface Log {
  error(context: unknown, message: string): void;
}

export class MatchService {
  constructor(
    private readonly repository: MatchRepository,
    private readonly lobbies: LobbyReader,
    private readonly matchEvents: MatchEvents,
    private readonly lobbyEvents: LobbyEvents,
    private readonly log: Log,
  ) {}

  async startMatch(rawCode: string, playerId: string): Promise<Match> {
    const code = normalizeLobbyCode(rawCode);
    const started = await this.repository.startMatch(code, (lobby) => {
      if (lobby.status !== "waiting") throw new LobbyNotWaitingError();
      const host = lobby.players.find((player) => player.seat === 0);
      if (!host) throw new LobbyNotFoundError();
      if (!lobby.players.some((player) => player.id === playerId)) {
        throw new MatchPlayerNotSeatedError();
      }
      if (host.id !== playerId) throw new NotHostError();
      if (!canStartMatch(lobby.players.length, host.id, playerId)) {
        throw new NotEnoughPlayersError();
      }
      return createMatchState(
        lobby.players.map((player) => ({
          id: player.id,
          displayName: player.displayName,
          seat: player.seat,
        })),
        (upperBound) => randomInt(upperBound),
      );
    });

    await this.publishLobby(started.lobby);
    await this.publishMatch(started.match);
    return toMatch(started.match);
  }

  async getMatch(rawCode: string): Promise<Match> {
    const match = await this.repository.findByLobbyCode(normalizeLobbyCode(rawCode));
    if (!match) throw new MatchNotFoundError();
    return toMatch(match);
  }

  async submitAction(rawCode: string, playerId: string, action: MatchAction): Promise<Match> {
    const code = normalizeLobbyCode(rawCode);
    try {
      const updated = await this.repository.saveAction(code, (current) => {
        try {
          return applyMatchAction(current.state, playerId, action);
        } catch (error) {
          if (error instanceof MatchRulesError) {
            throw new IllegalMatchActionError(error.message);
          }
          throw error;
        }
      });
      await this.publishMatch(updated);
      return toMatch(updated);
    } catch (error) {
      if (error instanceof MatchRulesError) {
        throw new IllegalMatchActionError(error.message);
      }
      throw error;
    }
  }

  async issueSubscribeToken(rawCode: string): Promise<RealtimeTokenRequest> {
    const code = normalizeLobbyCode(rawCode);
    const lobby = await this.lobbies.findByCode(code);
    if (!lobby) throw new LobbyNotFoundError();
    const match = await this.repository.findByLobbyCode(code);
    if (!match) throw new MatchNotFoundError();
    return this.matchEvents.createSubscribeToken(code);
  }

  private async publishMatch(match: MatchRecord): Promise<void> {
    try {
      await this.matchEvents.publishVersion(match.lobbyCode, match.version);
    } catch (error) {
      this.log.error(error, "Failed to publish match version");
    }
  }

  private async publishLobby(lobby: Lobby): Promise<void> {
    try {
      await this.lobbyEvents.publishVersion(lobby.code, lobby.version);
    } catch (error) {
      this.log.error(error, "Failed to publish lobby version after match start");
    }
  }
}

export function parseMatchState(value: unknown): MatchState {
  return matchStateSchema.parse(value);
}

function toMatch(record: MatchRecord): Match {
  return {
    id: record.id,
    lobbyCode: record.lobbyCode,
    version: record.version,
    state: record.state,
  };
}
