import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Lobby, MatchAction, MatchState } from "@rune-wars/shared";
import { ACTIONS_PER_TURN, CROWN, STARTING_HP } from "@rune-wars/shared";
import { LobbyNotFoundError } from "../lobby/lobby.errors.ts";
import {
  IllegalMatchActionError,
  MatchNotFoundError,
  NotEnoughPlayersError,
  NotHostError,
} from "./match.errors.ts";
import {
  MatchService,
  type LobbyEvents,
  type MatchEvents,
  type MatchRecord,
  type MatchRepository,
} from "./match.service.ts";

class MemoryMatchRepository implements MatchRepository {
  match: MatchRecord | null = null;
  lobby: Lobby;

  constructor(lobby: Lobby) {
    this.lobby = structuredClone(lobby);
  }

  async findByCode(code: string): Promise<Lobby | null> {
    return this.lobby.code === code ? structuredClone(this.lobby) : null;
  }

  async findByLobbyCode(code: string): Promise<MatchRecord | null> {
    if (this.lobby.code !== code) return null;
    return this.match ? structuredClone(this.match) : null;
  }

  async startMatch(
    code: string,
    decide: (lobby: Lobby) => MatchState,
  ): Promise<{ lobby: Lobby; match: MatchRecord }> {
    if (this.lobby.code !== code) throw new LobbyNotFoundError();
    const state = decide(this.lobby);
    this.lobby = {
      ...this.lobby,
      status: "in_match",
      version: this.lobby.version + 1,
    };
    this.match = {
      id: "match-1",
      lobbyCode: code,
      version: 1,
      state,
    };
    return {
      lobby: structuredClone(this.lobby),
      match: structuredClone(this.match),
    };
  }

  async saveAction(
    code: string,
    apply: (current: MatchRecord) => MatchState,
  ): Promise<MatchRecord> {
    if (!this.match || this.match.lobbyCode !== code) throw new MatchNotFoundError();
    const state = apply(this.match);
    this.match = {
      ...this.match,
      version: this.match.version + 1,
      state,
    };
    return structuredClone(this.match);
  }
}

function recordingEvents(published: number[]): MatchEvents & LobbyEvents {
  return {
    async publishVersion(_code, version) {
      published.push(version);
    },
    async createSubscribeToken(code) {
      return {
        keyName: "app.key",
        nonce: "nonce",
        mac: "mac",
        timestamp: 1,
        capability: JSON.stringify({ [`match:${code}`]: ["message-subscribe"] }),
      };
    },
  };
}

describe("match service", () => {
  it("lets the host start and rejects non-hosts or short tables", async () => {
    const short = waitingLobby();
    const shortRepo = new MemoryMatchRepository(short);
    const shortService = new MatchService(
      shortRepo,
      shortRepo,
      recordingEvents([]),
      recordingEvents([]),
      { error() {} },
    );
    await assert.rejects(() => shortService.startMatch(short.code, "p1"), NotEnoughPlayersError);

    const lobby = waitingLobby([
      { id: "p1", displayName: "Ada", seat: 0 },
      { id: "p2", displayName: "Bea", seat: 1 },
    ]);
    const repository = new MemoryMatchRepository(lobby);
    const published: number[] = [];
    const events = recordingEvents(published);
    const service = new MatchService(repository, repository, events, events, { error() {} });

    await assert.rejects(() => service.startMatch(lobby.code, "p2"), NotHostError);
    const match = await service.startMatch(lobby.code, "p1");
    assert.equal(match.state.fighters.length, 2);
    assert.equal(match.version, 1);
    assert.ok(published.length >= 2);
  });

  it("validates actions, persists the new version, then publishes", async () => {
    const lobby = waitingLobby([
      { id: "p1", displayName: "Ada", seat: 0 },
      { id: "p2", displayName: "Bea", seat: 1 },
    ]);
    const repository = new MemoryMatchRepository(lobby);
    const published: number[] = [];
    const events = recordingEvents(published);
    const service = new MatchService(repository, repository, events, events, { error() {} });
    const started = await service.startMatch(lobby.code, "p1");

    const activeId = started.state.activePlayerId;
    const actor = started.state.fighters.find((fighter) => fighter.playerId === activeId)!;
    const moveTo =
      actor.x === 0
        ? { x: 1, y: actor.y }
        : actor.x === 6
          ? { x: 5, y: actor.y }
          : actor.y === 0
            ? { x: actor.x, y: 1 }
            : { x: actor.x, y: actor.y - 1 };

    const afterMove = await service.submitAction(lobby.code, activeId, {
      type: "move",
      to: moveTo,
    });
    assert.equal(afterMove.version, 2);
    assert.equal(published.at(-1), 2);

    const otherId = activeId === "p1" ? "p2" : "p1";
    await assert.rejects(
      () => service.submitAction(lobby.code, otherId, { type: "endTurn" }),
      IllegalMatchActionError,
    );
  });

  it("resets a crown claim when the claimant is pushed off", async () => {
    const lobby = waitingLobby([
      { id: "a", displayName: "Ada", seat: 0 },
      { id: "b", displayName: "Bea", seat: 1 },
      { id: "c", displayName: "Cid", seat: 2 },
    ]);
    const repository = new MemoryMatchRepository(lobby);
    const events = recordingEvents([]);
    const service = new MatchService(repository, repository, events, events, { error() {} });
    await service.startMatch(lobby.code, "a");

    repository.match = {
      id: "match-1",
      lobbyCode: lobby.code,
      version: 1,
      state: {
        status: "active",
        fighters: [
          { playerId: "a", displayName: "Ada", seat: 0, x: CROWN.x - 1, y: CROWN.y, hp: STARTING_HP },
          { playerId: "b", displayName: "Bea", seat: 1, x: CROWN.x, y: CROWN.y, hp: STARTING_HP },
          { playerId: "c", displayName: "Cid", seat: 2, x: 0, y: 0, hp: STARTING_HP },
        ],
        turnOrder: ["a", "b", "c"],
        activePlayerId: "a",
        actionsRemaining: ACTIONS_PER_TURN,
        crownClaimPlayerId: "b",
        winnerId: null,
      },
    };

    const action: MatchAction = { type: "push", targetId: "b" };
    const updated = await service.submitAction(lobby.code, "a", action);
    assert.equal(updated.state.crownClaimPlayerId, null);
    assert.equal(updated.state.fighters.find((fighter) => fighter.playerId === "b")?.hp, STARTING_HP - 1);
    assert.equal(updated.version, 2);
  });
});

function waitingLobby(
  players: Lobby["players"] = [{ id: "p1", displayName: "Ada", seat: 0 }],
): Lobby {
  return {
    id: "lobby-1",
    code: "ABCDEF",
    version: 1,
    status: "waiting",
    maxPlayers: 4,
    players,
  };
}
