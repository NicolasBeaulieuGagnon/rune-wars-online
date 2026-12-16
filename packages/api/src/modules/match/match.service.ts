import { randomInt } from "node:crypto";
import {
  MatchRulesError,
  allPlayersLocked,
  canStartMatch,
  createMatchState,
  lockPlayerPlan,
  matchStateSchema,
  maybeResolveRound,
  normalizeLobbyCode,
  savePlayerPlan,
  seatBots,
  toClientMatchState,
  type BotStyle,
  type Lobby,
  type Match,
  type MatchClientState,
  type MatchState,
  type PlannedAction,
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

export interface SeatedBot {
  id: string;
  displayName: string;
  seat: number;
  botStyle: BotStyle;
}

export interface MatchRepository {
  findByLobbyCode(code: string): Promise<MatchRecord | null>;
  startMatch(
    code: string,
    decide: (lobby: Lobby) => { state: MatchState; bots: SeatedBot[] },
  ): Promise<{ lobby: Lobby; match: MatchRecord }>;
  /**
   * Apply a mutation inside a transaction. Return the same state object to skip
   * the write (used so all-ready and timeout resolve races commit exactly once).
   */
  mutate(
    code: string,
    apply: (current: MatchRecord) => MatchState,
  ): Promise<{ match: MatchRecord; changed: boolean }>;
  /** Drop a finished match and reopen the table for lock-in. */
  returnToLobby(code: string, playerId: string): Promise<Lobby>;
  /** Replace a finished match with a new one for the same humans. */
  rematch(
    code: string,
    playerId: string,
    decide: (lobby: Lobby) => { state: MatchState; bots: SeatedBot[] },
  ): Promise<{ lobby: Lobby; match: MatchRecord }>;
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
  private readonly timers = new Map<string, NodeJS.Timeout>();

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
      return openingRoster(lobby);
    });

    await this.publishLobby(started.lobby);
    await this.publishMatch(started.match);
    this.scheduleDeadline(started.match);
    return toMatch(started.match, playerId);
  }

  /**
   * Open the arena when every connected player has locked in.
   * A player who is still choosing, or a start that already landed, leaves the lobby waiting.
   */
  async startWhenReady(rawCode: string): Promise<void> {
    const code = normalizeLobbyCode(rawCode);
    try {
      const started = await this.repository.startMatch(code, (lobby) => {
        if (lobby.status !== "waiting") throw new LobbyNotWaitingError();
        if (!allPlayersLocked(lobby.players)) throw new PlayersStillChoosingError();
        return openingRoster(lobby);
      });
      await this.publishLobby(started.lobby);
      await this.publishMatch(started.match);
      this.scheduleDeadline(started.match);
    } catch (error) {
      if (
        error instanceof PlayersStillChoosingError ||
        error instanceof MatchAlreadyStartedError ||
        error instanceof LobbyNotWaitingError
      ) {
        return;
      }
      throw error;
    }
  }

  async getMatch(rawCode: string, playerId: string): Promise<Match> {
    const code = normalizeLobbyCode(rawCode);
    const resolved = await this.resolveIfDue(code);
    if (resolved) return toMatch(resolved, playerId);

    const match = await this.repository.findByLobbyCode(code);
    if (!match) throw new MatchNotFoundError();
    this.scheduleDeadline(match);
    return toMatch(match, playerId);
  }

  async savePlan(
    rawCode: string,
    playerId: string,
    patch: { beat1?: PlannedAction | null; beat2?: PlannedAction | null },
  ): Promise<Match> {
    const code = normalizeLobbyCode(rawCode);
    try {
      const { match, changed } = await this.repository.mutate(code, (current) => {
        const due = maybeResolveRound(current.state, Date.now());
        if (due !== current.state) return due;
        try {
          return savePlayerPlan(current.state, playerId, patch);
        } catch (error) {
          if (error instanceof MatchRulesError) {
            throw new IllegalMatchActionError(error.message);
          }
          throw error;
        }
      });
      if (changed) {
        await this.publishMatch(match);
        this.scheduleDeadline(match);
      }
      return toMatch(match, playerId);
    } catch (error) {
      if (error instanceof MatchRulesError) {
        throw new IllegalMatchActionError(error.message);
      }
      throw error;
    }
  }

  async lockPlan(rawCode: string, playerId: string): Promise<Match> {
    const code = normalizeLobbyCode(rawCode);
    try {
      const { match, changed } = await this.repository.mutate(code, (current) => {
        const due = maybeResolveRound(current.state, Date.now());
        if (due !== current.state) return due;
        try {
          const locked = lockPlayerPlan(current.state, playerId);
          return maybeResolveRound(locked, Date.now());
        } catch (error) {
          if (error instanceof MatchRulesError) {
            throw new IllegalMatchActionError(error.message);
          }
          throw error;
        }
      });
      if (changed) {
        await this.publishMatch(match);
        this.scheduleDeadline(match);
      }
      return toMatch(match, playerId);
    } catch (error) {
      if (error instanceof MatchRulesError) {
        throw new IllegalMatchActionError(error.message);
      }
      throw error;
    }
  }

  async returnToLobby(rawCode: string, playerId: string): Promise<Lobby> {
    const code = normalizeLobbyCode(rawCode);
    const lobby = await this.repository.returnToLobby(code, playerId);
    this.clearDeadline(code);
    await this.publishLobby(lobby);
    return lobby;
  }

  async rematch(rawCode: string, playerId: string): Promise<Match> {
    const code = normalizeLobbyCode(rawCode);
    const started = await this.repository.rematch(code, playerId, openingRoster);
    this.clearDeadline(code);
    await this.publishLobby(started.lobby);
    await this.publishMatch(started.match);
    this.scheduleDeadline(started.match);
    return toMatch(started.match, playerId);
  }

  async issueSubscribeToken(rawCode: string): Promise<RealtimeTokenRequest> {
    const code = normalizeLobbyCode(rawCode);
    const lobby = await this.lobbies.findByCode(code);
    if (!lobby) throw new LobbyNotFoundError();
    const match = await this.repository.findByLobbyCode(code);
    if (!match) throw new MatchNotFoundError();
    return this.matchEvents.createSubscribeToken(code);
  }

  /** Clears timers — useful for tests. */
  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  private clearDeadline(code: string): void {
    const existing = this.timers.get(code);
    if (existing) clearTimeout(existing);
    this.timers.delete(code);
  }

  private async resolveIfDue(code: string): Promise<MatchRecord | null> {
    const { match, changed } = await this.repository.mutate(code, (current) =>
      maybeResolveRound(current.state, Date.now()),
    );
    if (changed) {
      await this.publishMatch(match);
      this.scheduleDeadline(match);
      return match;
    }
    return null;
  }

  private scheduleDeadline(match: MatchRecord): void {
    const existing = this.timers.get(match.lobbyCode);
    if (existing) clearTimeout(existing);
    this.timers.delete(match.lobbyCode);

    if (match.state.status !== "active" || match.state.phase !== "planning") return;
    if (!match.state.planningDeadlineAt) return;

    const deadlineMs = Date.parse(match.state.planningDeadlineAt);
    if (!Number.isFinite(deadlineMs)) return;

    const delay = Math.max(0, deadlineMs - Date.now());
    const code = match.lobbyCode;
    const timer = setTimeout(() => {
      this.timers.delete(code);
      void this.resolveIfDue(code).catch((error) => {
        this.log.error(error, "Failed to resolve match on planning deadline");
      });
    }, delay);
    // Don't keep the process alive solely for match timers in tests.
    timer.unref?.();
    this.timers.set(code, timer);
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

class PlayersStillChoosingError extends Error {
  constructor() {
    super("Players are still choosing");
    this.name = "PlayersStillChoosingError";
  }
}

function openingRoster(lobby: Lobby): { state: MatchState; bots: SeatedBot[] } {
  const roster = seatBots(
    lobby.code,
    lobby.players.map((player) => ({
      id: player.id,
      displayName: player.displayName,
      seat: player.seat,
      characterId: player.characterId ?? "farmer",
    })),
    (upperBound) => randomInt(upperBound),
  );
  return {
    state: createMatchState(roster, (upperBound) => randomInt(upperBound)),
    bots: roster.flatMap((player) =>
      player.botStyle
        ? [
            {
              id: player.id,
              displayName: player.displayName,
              seat: player.seat,
              botStyle: player.botStyle,
            },
          ]
        : [],
    ),
  };
}

function toMatch(record: MatchRecord, viewerId: string): Match {
  const state: MatchClientState = toClientMatchState(record.state, viewerId);
  return {
    id: record.id,
    lobbyCode: record.lobbyCode,
    version: record.version,
    state,
  };
}
