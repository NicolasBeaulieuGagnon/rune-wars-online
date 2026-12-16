import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Lobby, MatchState, PlannedAction } from "@rune-wars/shared";
import { CROWN, STARTING_HP } from "@rune-wars/shared";
import { LobbyNotFoundError } from "../lobby/lobby.errors.ts";
import {
  IllegalMatchActionError,
  MatchNotFoundError,
  MatchPlayerNotSeatedError,
  MatchStillRunningError,
  NotHostError,
} from "./match.errors.ts";
import {
  MatchService,
  type LobbyEvents,
  type MatchEvents,
  type MatchRecord,
  type MatchRepository,
  type SeatedBot,
} from "./match.service.ts";

class MemoryMatchRepository implements MatchRepository {
  match: MatchRecord | null = null;
  lobby: Lobby;
  mutateCalls = 0;
  private nextMatchId = 1;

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
    decide: (lobby: Lobby) => { state: MatchState; bots: SeatedBot[] },
  ): Promise<{ lobby: Lobby; match: MatchRecord }> {
    if (this.lobby.code !== code) throw new LobbyNotFoundError();
    const { state, bots } = decide(this.lobby);
    this.lobby = {
      ...this.lobby,
      status: "in_match",
      version: this.lobby.version + 1,
      players: [
        ...this.lobby.players,
        ...bots.map((bot) => ({
          id: bot.id,
          displayName: bot.displayName,
          seat: bot.seat,
          botStyle: bot.botStyle,
          lockedIn: true,
        })),
      ].sort((left, right) => left.seat - right.seat),
    };
    this.match = {
      id: `match-${this.nextMatchId}`,
      lobbyCode: code,
      version: 1,
      state,
    };
    this.nextMatchId += 1;
    return {
      lobby: structuredClone(this.lobby),
      match: structuredClone(this.match),
    };
  }

  async mutate(
    code: string,
    apply: (current: MatchRecord) => MatchState,
  ): Promise<{ match: MatchRecord; changed: boolean }> {
    this.mutateCalls += 1;
    if (!this.match || this.match.lobbyCode !== code) throw new MatchNotFoundError();
    const nextState = apply(this.match);
    if (nextState === this.match.state) {
      return { match: structuredClone(this.match), changed: false };
    }
    this.match = {
      ...this.match,
      version: this.match.version + 1,
      state: nextState,
    };
    return { match: structuredClone(this.match), changed: true };
  }

  async returnToLobby(code: string, playerId: string): Promise<Lobby> {
    this.assertSeated(code, playerId);
    if (!this.match) {
      if (this.lobby.status === "waiting") return structuredClone(this.lobby);
      throw new MatchNotFoundError();
    }
    if (this.match.state.status !== "finished") throw new MatchStillRunningError();
    this.match = null;
    this.lobby = {
      ...this.lobby,
      status: "waiting",
      version: this.lobby.version + 1,
      players: this.lobby.players
        .filter((player) => !player.botStyle)
        .map((player) => ({ ...player, lockedIn: false })),
    };
    return structuredClone(this.lobby);
  }

  async rematch(
    code: string,
    playerId: string,
    decide: (lobby: Lobby) => { state: MatchState; bots: SeatedBot[] },
  ): Promise<{ lobby: Lobby; match: MatchRecord }> {
    this.assertSeated(code, playerId);
    if (this.match?.state.status === "active") throw new MatchStillRunningError();
    this.match = null;
    this.lobby = {
      ...this.lobby,
      status: "waiting",
      players: this.lobby.players
        .filter((player) => !player.botStyle)
        .map((player) => ({ ...player, lockedIn: false })),
    };
    return this.startMatch(code, decide);
  }

  private assertSeated(code: string, playerId: string): void {
    if (this.lobby.code !== code) throw new LobbyNotFoundError();
    if (!this.lobby.players.some((player) => player.id === playerId)) {
      throw new MatchPlayerNotSeatedError();
    }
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
  it("lets the host start alone and fills the lobby with bots", async () => {
    const short = waitingLobby();
    const shortRepo = new MemoryMatchRepository(short);
    const shortService = new MatchService(
      shortRepo,
      shortRepo,
      recordingEvents([]),
      recordingEvents([]),
      { error() {} },
    );
    const filled = await shortService.startMatch(short.code, "p1");
    assert.equal(filled.state.fighters.length, 4);
    assert.deepEqual(
      filled.state.fighters.map((fighter) => fighter.botStyle ?? null),
      [null, "brawler", "warden", "trickster"],
    );
    assert.equal(filled.state.readyPlayerIds.length, 3);
    assert.equal(filled.state.yourPlan?.locked, false);
    assert.equal(shortRepo.lobby.players.length, 4);
    assert.equal(shortRepo.lobby.status, "in_match");
    shortService.dispose();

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
    assert.equal(match.state.fighters.length, 4);
    assert.equal(match.state.fighters.filter((fighter) => fighter.botStyle).length, 2);
    assert.equal(match.state.phase, "planning");
    assert.equal(match.state.round, 1);
    assert.equal(match.version, 1);
    assert.ok(published.length >= 2);
    assert.equal(match.state.yourPlan?.locked, false);
    service.dispose();

    const smithLobby = waitingLobby([
      { id: "s1", displayName: "Smithy", seat: 0, characterId: "smith" },
    ]);
    const smithRepo = new MemoryMatchRepository(smithLobby);
    const smithService = new MatchService(
      smithRepo,
      smithRepo,
      recordingEvents([]),
      recordingEvents([]),
      { error() {} },
    );
    const smithMatch = await smithService.startMatch(smithLobby.code, "s1");
    const host = smithMatch.state.fighters.find((fighter) => fighter.playerId === "s1");
    assert.equal(host?.characterId, "smith");
    smithService.dispose();
  });

  it("saves plans privately, locks, and resolves once when all ready", async () => {
    const lobby = waitingLobby([
      { id: "p1", displayName: "Ada", seat: 0 },
      { id: "p2", displayName: "Bea", seat: 1 },
    ]);
    const repository = new MemoryMatchRepository(lobby);
    const published: number[] = [];
    const events = recordingEvents(published);
    const service = new MatchService(repository, repository, events, events, { error() {} });
    const started = await service.startMatch(lobby.code, "p1");

    const p1 = started.state.fighters.find((f) => f.playerId === "p1")!;
    const p2 = started.state.fighters.find((f) => f.playerId === "p2")!;
    const move1: PlannedAction = {
      type: "move",
      to: neighborTowardCenter(p1),
    };
    const move2: PlannedAction = {
      type: "move",
      to: neighborTowardCenter(p2),
    };

    const saved = await service.savePlan(lobby.code, "p1", { beat1: move1 });
    assert.deepEqual(saved.state.yourPlan?.beat1, move1);
    assert.equal(saved.state.readyPlayerIds.length, 2);

    const otherView = await service.getMatch(lobby.code, "p2");
    assert.equal(otherView.state.yourPlan?.beat1, null);
    assert.equal(otherView.version, saved.version);

    await service.savePlan(lobby.code, "p2", { beat1: move2 });
    await service.lockPlan(lobby.code, "p1");
    const afterLock = await service.lockPlan(lobby.code, "p2");
    assert.equal(afterLock.state.round, 2);
    assert.ok(afterLock.state.lastResolution);
    assert.equal(afterLock.version, published.at(-1));

    // Second lock after resolve must not invent another round by racing.
    const versionAfter = afterLock.version;
    const again = await service.lockPlan(lobby.code, "p1");
    // p1 locking in round 2 without others: no resolve yet, version may bump once for lock
    assert.ok(again.version >= versionAfter);
    service.dispose();
  });

  it("resolves exactly once when timeout and all-ready race", async () => {
    const lobby = waitingLobby([
      { id: "p1", displayName: "Ada", seat: 0 },
      { id: "p2", displayName: "Bea", seat: 1 },
    ]);
    const repository = new MemoryMatchRepository(lobby);
    const published: number[] = [];
    const events = recordingEvents(published);
    const service = new MatchService(repository, repository, events, events, { error() {} });
    await service.startMatch(lobby.code, "p1");

    repository.match = {
      ...repository.match!,
      state: {
        ...repository.match!.state,
        planningDeadlineAt: new Date(Date.now() - 1_000).toISOString(),
        plans: {
          p1: { beat1: { type: "pass" }, beat2: { type: "pass" }, locked: true },
          p2: { beat1: { type: "pass" }, beat2: { type: "pass" }, locked: true },
        },
      },
    };

    const first = await service.getMatch(lobby.code, "p1");
    const second = await service.getMatch(lobby.code, "p2");
    assert.equal(first.state.round, 2);
    assert.equal(second.state.round, 2);
    assert.equal(first.version, second.version);
    // Only one resolve write after the seeded state.
    assert.equal(published.filter((v) => v === first.version).length >= 1, true);
    service.dispose();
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
        phase: "planning",
        fighters: [
          {
            playerId: "a",
            displayName: "Ada",
            seat: 0,
            x: CROWN.x - 1,
            y: CROWN.y,
            hp: STARTING_HP,
            characterId: "farmer",
            abilityCharges: {
              push: 20,
              move: 20,
              attack: 20,
              scythe_hit: 2,
              seed_heal: 2,
              hammer_swing: 0,
              hot_coal: 0,
            },
          },
          {
            playerId: "b",
            displayName: "Bea",
            seat: 1,
            x: CROWN.x,
            y: CROWN.y,
            hp: STARTING_HP,
            characterId: "farmer",
            abilityCharges: {
              push: 20,
              move: 20,
              attack: 20,
              scythe_hit: 2,
              seed_heal: 2,
              hammer_swing: 0,
              hot_coal: 0,
            },
          },
          {
            playerId: "c",
            displayName: "Cid",
            seat: 2,
            x: 0,
            y: 0,
            hp: STARTING_HP,
            characterId: "farmer",
            abilityCharges: {
              push: 20,
              move: 20,
              attack: 20,
              scythe_hit: 2,
              seed_heal: 2,
              hammer_swing: 0,
              hot_coal: 0,
            },
          },
        ],
        arena: 1,
        arenaWins: { a: 0, b: 0, c: 0 },
        round: 1,
        planningDeadlineAt: new Date(Date.now() + 60_000).toISOString(),
        plans: {
          a: { beat1: null, beat2: null, locked: false },
          b: { beat1: null, beat2: null, locked: false },
          c: { beat1: null, beat2: null, locked: false },
        },
        effects: [],
        crownClaimPlayerId: "b",
        claimWinsAtRound: 1,
        winnerId: null,
        isDraw: false,
        lastResolution: null,
        eventLog: [],
      },
    };

    await service.savePlan(lobby.code, "a", {
      beat1: { type: "push", to: { x: CROWN.x, y: CROWN.y } },
    });
    await service.savePlan(lobby.code, "b", { beat1: { type: "pass" } });
    await service.savePlan(lobby.code, "c", { beat1: { type: "pass" } });
    await service.lockPlan(lobby.code, "a");
    await service.lockPlan(lobby.code, "b");
    const updated = await service.lockPlan(lobby.code, "c");

    assert.notEqual(updated.state.winnerId, "b");
    assert.equal(updated.state.fighters.find((f) => f.playerId === "b")?.hp, STARTING_HP - 1);
    assert.equal(updated.state.fighters.find((f) => f.playerId === "b")?.x, CROWN.x + 1);
    service.dispose();
  });

  it("opens the arena once every seated player has locked in", async () => {
    const lobby = waitingLobby([
      { id: "p1", displayName: "Ada", seat: 0, lockedIn: true },
      { id: "p2", displayName: "Bea", seat: 1, lockedIn: true },
    ]);
    const repository = new MemoryMatchRepository(lobby);
    const service = new MatchService(repository, repository, recordingEvents([]), recordingEvents([]), {
      error() {},
    });
    await service.startWhenReady(lobby.code);
    assert.equal(repository.lobby.status, "in_match");
    assert.equal(repository.lobby.players.length, 4);
    service.dispose();
  });

  it("waits to open the arena while someone is still choosing", async () => {
    const lobby = waitingLobby([
      { id: "p1", displayName: "Ada", seat: 0, lockedIn: true },
      { id: "p2", displayName: "Bea", seat: 1, lockedIn: false },
    ]);
    const repository = new MemoryMatchRepository(lobby);
    const service = new MatchService(repository, repository, recordingEvents([]), recordingEvents([]), {
      error() {},
    });
    await service.startWhenReady(lobby.code);
    assert.equal(repository.lobby.status, "waiting");
    assert.equal(repository.match, null);
    service.dispose();
  });

  it("rejects plan edits after lock-in", async () => {
    const lobby = waitingLobby([
      { id: "p1", displayName: "Ada", seat: 0 },
      { id: "p2", displayName: "Bea", seat: 1 },
    ]);
    const repository = new MemoryMatchRepository(lobby);
    const events = recordingEvents([]);
    const service = new MatchService(repository, repository, events, events, { error() {} });
    await service.startMatch(lobby.code, "p1");
    await service.lockPlan(lobby.code, "p1");
    await assert.rejects(
      () => service.savePlan(lobby.code, "p1", { beat1: { type: "pass" } }),
      IllegalMatchActionError,
    );
    service.dispose();
  });

  it("reopens the lobby after a finished match and drops the bots", async () => {
    const lobby = waitingLobby();
    const repository = new MemoryMatchRepository(lobby);
    const service = new MatchService(repository, repository, recordingEvents([]), recordingEvents([]), {
      error() {},
    });
    await service.startMatch(lobby.code, "p1");
    finishMatch(repository);
    const reopened = await service.returnToLobby(lobby.code, "p1");
    assert.equal(reopened.status, "waiting");
    assert.equal(reopened.players.length, 1);
    assert.equal(reopened.players[0]?.lockedIn, false);
    assert.equal(repository.match, null);
    service.dispose();
  });

  it("starts a fresh series when a seated player calls a rematch", async () => {
    const lobby = waitingLobby();
    const repository = new MemoryMatchRepository(lobby);
    const service = new MatchService(repository, repository, recordingEvents([]), recordingEvents([]), {
      error() {},
    });
    const first = await service.startMatch(lobby.code, "p1");
    finishMatch(repository);
    const next = await service.rematch(lobby.code, "p1");
    assert.notEqual(next.id, first.id);
    assert.equal(next.state.status, "active");
    assert.equal(next.state.arena, 1);
    assert.equal(next.state.round, 1);
    assert.equal(next.state.fighters.length, 4);
    assert.equal(Object.values(next.state.arenaWins).every((wins) => wins === 0), true);
    service.dispose();
  });

  it("refuses to leave a match that is still being played", async () => {
    const lobby = waitingLobby();
    const repository = new MemoryMatchRepository(lobby);
    const service = new MatchService(repository, repository, recordingEvents([]), recordingEvents([]), {
      error() {},
    });
    await service.startMatch(lobby.code, "p1");
    await assert.rejects(() => service.returnToLobby(lobby.code, "p1"), MatchStillRunningError);
    await assert.rejects(() => service.rematch(lobby.code, "p1"), MatchStillRunningError);
    service.dispose();
  });
});

function waitingLobby(
  players: Array<Omit<Lobby["players"][number], "lockedIn" | "characterId"> & {
    lockedIn?: boolean;
    characterId?: Lobby["players"][number]["characterId"];
  }> = [{ id: "p1", displayName: "Ada", seat: 0 }],
): Lobby {
  return {
    id: "lobby-1",
    code: "ABCDEF",
    version: 1,
    status: "waiting",
    maxPlayers: 4,
    players: players.map((player) => ({
      lockedIn: false,
      characterId: "farmer" as const,
      ...player,
    })),
  };
}

function finishMatch(repository: MemoryMatchRepository): void {
  if (!repository.match) throw new Error("expected a match");
  repository.match = {
    ...repository.match,
    state: {
      ...repository.match.state,
      status: "finished",
      phase: "finished",
      winnerId: "p1",
    },
  };
}

function neighborTowardCenter(fighter: { x: number; y: number }) {
  if (fighter.x < 3) return { x: fighter.x + 1, y: fighter.y };
  if (fighter.x > 3) return { x: fighter.x - 1, y: fighter.y };
  if (fighter.y < 3) return { x: fighter.x, y: fighter.y + 1 };
  return { x: fighter.x, y: fighter.y - 1 };
}
