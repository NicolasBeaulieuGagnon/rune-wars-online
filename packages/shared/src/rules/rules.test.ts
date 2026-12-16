import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BOARD_HEIGHT, BOARD_WIDTH, cellsWithin, isOnBoard, orthogonalNeighbors } from "./board-rules.ts";
import {
  canJoinLobby,
  closesLobby,
  generateLobbyCode,
  isDisplayName,
  isLobbyCode,
  nextOpenSeat,
  normalizeDisplayName,
  normalizeLobbyCode,
} from "./lobby-rules.ts";
import {
  ABILITY_CATEGORIES,
  CROWN,
  EARLY_PLANNING_MS,
  LATE_PLANNING_MS,
  STARTING_HP,
  createMatchState,
  listLegalPlanActions,
  lockPlayerPlan,
  maybeResolveRound,
  resolveRound,
  savePlayerPlan,
  toClientMatchState,
  type MatchState,
} from "./match-rules.ts";

describe("lobby rules", () => {
  it("normalizes names and codes", () => {
    assert.equal(normalizeDisplayName("  Ada   Wren  "), "Ada Wren");
    assert.equal(isDisplayName("Ada Wren"), true);
    assert.equal(isDisplayName(""), false);
    assert.equal(normalizeLobbyCode(" ab23cd "), "AB23CD");
    assert.equal(isLobbyCode("AB23CD"), true);
    assert.equal(isLobbyCode("AB23C0"), false);
  });

  it("builds a code only from the unambiguous alphabet", () => {
    const code = generateLobbyCode((upperBound) => upperBound - 1);
    assert.equal(code, "999999");
    assert.equal(isLobbyCode(generateLobbyCode(() => 0)), true);
  });

  it("assigns the lowest open seat and stops at four players", () => {
    assert.equal(nextOpenSeat([0, 2]), 1);
    assert.equal(nextOpenSeat([0, 1, 2, 3]), null);
    assert.equal(canJoinLobby(3, 4), true);
    assert.equal(canJoinLobby(4, 4), false);
    assert.equal(closesLobby(1), true);
    assert.equal(closesLobby(2), false);
  });
});

describe("board rules", () => {
  it("uses a 7×7 board and orthogonal steps", () => {
    assert.equal(BOARD_WIDTH, 7);
    assert.equal(BOARD_HEIGHT, 7);
    assert.equal(isOnBoard({ x: 6, y: 6 }), true);
    assert.equal(isOnBoard({ x: 7, y: 0 }), false);
    assert.deepEqual(orthogonalNeighbors({ x: 0, y: 0 }), [
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ]);

    const steps = cellsWithin({ x: 0, y: 0 }, 1);
    assert.deepEqual(steps, [
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
    ]);
  });
});

describe("match rules — simultaneous planning", () => {
  const players = [
    { id: "a", displayName: "Ada", seat: 0 },
    { id: "b", displayName: "Bea", seat: 1 },
    { id: "c", displayName: "Cid", seat: 2 },
    { id: "d", displayName: "Dee", seat: 3 },
  ];

  it("spawns in corners and opens planning with a 60s deadline", () => {
    const now = 1_000_000;
    const state = createMatchState(players, () => 0, now);
    assert.equal(state.fighters.length, 4);
    assert.equal(state.phase, "planning");
    assert.equal(state.round, 1);
    assert.equal(state.planningDeadlineAt, new Date(now + EARLY_PLANNING_MS).toISOString());
    assert.equal(state.eventLog.length >= 1, true);
    for (const fighter of state.fighters) {
      const corner =
        (fighter.x === 0 || fighter.x === 6) && (fighter.y === 0 || fighter.y === 6);
      assert.equal(corner, true);
      assert.equal(fighter.hp, STARTING_HP);
    }
  });

  it("appends resolution lines to the event log", () => {
    let state = baseState();
    state = savePlayerPlan(state, "a", { beat1: { type: "move", to: { x: 2, y: 1 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "pass" } });
    state = lockPlayerPlan(state, "a");
    state = lockPlayerPlan(state, "b");
    const resolved = resolveRound(state, 0);
    assert.equal(resolved.eventLog.some((entry) => entry.message.includes("Round 1 resolves")), true);
    assert.equal(resolved.eventLog.some((entry) => /A moves/.test(entry.message)), true);
    assert.equal(resolved.eventLog.some((entry) => entry.message.includes("Round 2 planning")), true);
  });

  it("resolves each beat through Disruption → Movement → Enhancers → Damage → Specials", () => {
    let state = baseState();
    state = lockAll(passRound(state, 0), 0);
    const resolved = resolveRound(state, 0);
    const beat1 = resolved.lastResolution?.steps.filter((step) => step.beat === 1) ?? [];
    assert.deepEqual(
      beat1.map((step) => step.step),
      [...ABILITY_CATEGORIES],
    );
    assert.equal(beat1.find((step) => step.step === "enhancer")?.results.length, 0);
    assert.equal(beat1.find((step) => step.step === "special")?.results.length, 0);
  });

  it("hides other players' plans in the client view", () => {
    let state = baseState();
    state = savePlayerPlan(state, "a", { beat1: { type: "move", to: { x: 2, y: 1 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "move", to: { x: 5, y: 6 } } });
    const view = toClientMatchState(state, "a");
    assert.deepEqual(view.yourPlan?.beat1, { type: "move", to: { x: 2, y: 1 } });
    assert.equal(view.readyPlayerIds.length, 0);
    assert.equal("plans" in view, false);
  });

  it("resolves early when every survivor locks in", () => {
    let state = baseState();
    state = savePlayerPlan(state, "a", { beat1: { type: "move", to: { x: 2, y: 1 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "move", to: { x: 5, y: 6 } } });
    state = lockPlayerPlan(state, "a");
    assert.equal(maybeResolveRound(state, 0), state);
    state = lockPlayerPlan(state, "b");
    const resolved = maybeResolveRound(state, 0);
    assert.notEqual(resolved, state);
    assert.equal(resolved.round, 2);
    assert.equal(resolved.lastResolution?.round, 1);
    assert.equal(resolved.fighters.find((f) => f.playerId === "a")?.x, 2);
  });

  it("resolves on timeout using saved plans and treating empty slots as pass", () => {
    let state = baseState();
    state = {
      ...state,
      planningDeadlineAt: new Date(5_000).toISOString(),
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "move", to: { x: 2, y: 1 } } });
    // b never plans or locks
    const beforeDeadline = maybeResolveRound(state, 4_999);
    assert.equal(beforeDeadline, state);

    const after = maybeResolveRound(state, 5_000);
    assert.equal(after.round, 2);
    assert.equal(after.fighters.find((f) => f.playerId === "a")?.x, 2);
    assert.equal(after.fighters.find((f) => f.playerId === "b")?.x, 6);
    assert.deepEqual(after.lastResolution?.plans.b?.beat1, { type: "pass" });
    assert.deepEqual(after.lastResolution?.plans.b?.beat2, { type: "pass" });
  });

  it("uses five-minute deadlines from round 3", () => {
    const state = createMatchState(
      [
        { id: "a", displayName: "Ada", seat: 0 },
        { id: "b", displayName: "Bea", seat: 1 },
      ],
      () => 0,
      0,
    );
    const locked = lockAll(passRound(state, 0), 0);
    const round2 = maybeResolveRound(locked, 0);
    assert.equal(round2.round, 2);
    const locked2 = lockAll(round2, 60_000);
    const round3 = maybeResolveRound(locked2, 60_000);
    assert.equal(round3.round, 3);
    assert.equal(
      round3.planningDeadlineAt,
      new Date(60_000 + LATE_PLANNING_MS).toISOString(),
    );
  });

  it("fails colliding moves to the same tile", () => {
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 2, 3), fighter("b", 4, 3)],
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "move", to: { x: 3, y: 3 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "move", to: { x: 3, y: 3 } } });
    state = lockPlayerPlan(state, "a");
    state = lockPlayerPlan(state, "b");
    const resolved = resolveRound(state, 0);
    assert.equal(resolved.fighters.find((f) => f.playerId === "a")?.x, 2);
    assert.equal(resolved.fighters.find((f) => f.playerId === "b")?.x, 4);
    const moveStep = resolved.lastResolution?.steps.find(
      (s) => s.beat === 1 && s.step === "movement",
    );
    assert.equal(moveStep?.results.every((r) => !r.success), true);
    assert.match(moveStep?.results[0]?.reason ?? "", /same tile/i);
  });

  it("allows mutual pushes when both destinations are open", () => {
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 2, 3), fighter("b", 3, 3)],
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "push", to: { x: 3, y: 3 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "push", to: { x: 2, y: 3 } } });
    state = lockPlayerPlan(state, "a");
    state = lockPlayerPlan(state, "b");
    const resolved = resolveRound(state, 0);
    assert.equal(resolved.fighters.find((f) => f.playerId === "a")?.x, 1);
    assert.equal(resolved.fighters.find((f) => f.playerId === "b")?.x, 4);
  });

  it("blocks chain pushes by validating against the push-step snapshot", () => {
    // a pushes b into c's tile; c does not move — a's push fails as occupied.
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 1, 3), fighter("b", 2, 3), fighter("c", 3, 3)],
      plans: {
        a: { beat1: null, beat2: null, locked: false },
        b: { beat1: null, beat2: null, locked: false },
        c: { beat1: null, beat2: null, locked: false },
      },
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "push", to: { x: 2, y: 3 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "pass" } });
    state = savePlayerPlan(state, "c", { beat1: { type: "pass" } });
    state = lockAll(state, 0);
    const resolved = resolveRound(state, 0);
    assert.equal(resolved.fighters.find((f) => f.playerId === "b")?.x, 2);
    const pushStep = resolved.lastResolution?.steps.find(
      (s) => s.beat === 1 && s.step === "disruption",
    );
    const aResult = pushStep?.results.find((r) => r.playerId === "a");
    assert.equal(aResult?.success, false);
    assert.match(aResult?.reason ?? "", /occupied/i);
  });

  it("cancels conflicting pushes on the same fighter", () => {
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 2, 3), fighter("b", 3, 3), fighter("c", 4, 3)],
      plans: {
        a: { beat1: null, beat2: null, locked: false },
        b: { beat1: null, beat2: null, locked: false },
        c: { beat1: null, beat2: null, locked: false },
      },
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "push", to: { x: 3, y: 3 } } });
    state = savePlayerPlan(state, "c", { beat1: { type: "push", to: { x: 3, y: 3 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "pass" } });
    state = lockAll(state, 0);
    const resolved = resolveRound(state, 0);
    assert.equal(resolved.fighters.find((f) => f.playerId === "b")?.x, 3);
    const pushStep = resolved.lastResolution?.steps.find(
      (s) => s.beat === 1 && s.step === "disruption",
    );
    assert.equal(pushStep?.results.every((r) => !r.success), true);
  });

  it("applies simultaneous knockouts as a draw when everyone remaining dies", () => {
    let state: MatchState = {
      ...baseState(),
      fighters: [
        { ...fighter("a", 2, 3), hp: 1 },
        { ...fighter("b", 3, 3), hp: 1 },
      ],
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "attack", to: { x: 3, y: 3 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "attack", to: { x: 2, y: 3 } } });
    state = lockPlayerPlan(state, "a");
    state = lockPlayerPlan(state, "b");
    const resolved = resolveRound(state, 0);
    assert.equal(resolved.status, "active");
    assert.equal(resolved.isDraw, false);
    assert.equal(resolved.winnerId, null);
    assert.equal(resolved.arena, 2);
    assert.equal(resolved.round, 1);
    assert.equal(resolved.arenaWins.a, 0);
    assert.equal(resolved.arenaWins.b, 0);
    assert.equal(resolved.lastResolution?.endedArena, true);
    assert.equal(resolved.lastResolution?.arenaWinnerId, null);
    assert.equal(resolved.fighters.every((fighter) => fighter.hp === STARTING_HP), true);
  });

  it("claims the crown by finishing a round on it and wins by holding through the next", () => {
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", CROWN.x, CROWN.y), fighter("b", 0, 0)],
    };
    state = lockAll(passRound(state, 0), 0);
    state = resolveRound(state, 0);
    assert.equal(state.crownClaimPlayerId, "a");
    assert.equal(state.claimWinsAtRound, 2);
    assert.equal(state.round, 2);

    state = lockAll(passRound(state, 1_000), 1_000);
    state = resolveRound(state, 1_000);
    assert.equal(state.status, "active");
    assert.equal(state.winnerId, null);
    assert.equal(state.arenaWins.a, 1);
    assert.equal(state.arena, 2);
    assert.equal(state.round, 1);
    assert.equal(state.crownClaimPlayerId, null);
    assert.equal(state.lastResolution?.endedArena, true);
    assert.equal(state.lastResolution?.arenaWinnerId, "a");
    assert.equal(state.fighters.every((fighter) => fighter.hp === STARTING_HP), true);
  });

  it("ends the match when a fighter takes a third arena", () => {
    let state: MatchState = {
      ...baseState(),
      arenaWins: { a: 2, b: 0 },
      fighters: [fighter("a", CROWN.x, CROWN.y), fighter("b", 0, 0)],
      crownClaimPlayerId: "a",
      claimWinsAtRound: 1,
    };
    state = lockAll(passRound(state, 0), 0);
    state = resolveRound(state, 0);
    assert.equal(state.status, "finished");
    assert.equal(state.phase, "finished");
    assert.equal(state.winnerId, "a");
    assert.equal(state.arenaWins.a, 3);
    assert.equal(state.arena, 1);
    assert.equal(state.fighters.find((fighter) => fighter.playerId === "a")?.x, CROWN.x);
    assert.equal(state.lastResolution?.endedArena, true);
    assert.equal(state.lastResolution?.arenaWinnerId, "a");
  });

  it("breaks a crown claim when pushed off, even if the claimant returns later", () => {
    let state: MatchState = {
      ...baseState(),
      fighters: [
        fighter("a", CROWN.x - 1, CROWN.y),
        fighter("b", CROWN.x, CROWN.y),
        fighter("c", 0, 0),
      ],
      plans: {
        a: { beat1: null, beat2: null, locked: false },
        b: { beat1: null, beat2: null, locked: false },
        c: { beat1: null, beat2: null, locked: false },
      },
      crownClaimPlayerId: "b",
      claimWinsAtRound: 1,
      round: 1,
    };
    state = savePlayerPlan(state, "a", {
      beat1: { type: "push", to: { x: CROWN.x, y: CROWN.y } },
    });
    state = savePlayerPlan(state, "b", {
      beat1: { type: "pass" },
      beat2: { type: "move", to: { x: CROWN.x, y: CROWN.y } },
    });
    state = savePlayerPlan(state, "c", { beat1: { type: "pass" } });
    state = lockAll(state, 0);
    const resolved = resolveRound(state, 0);
    const pushed = resolved.fighters.find((f) => f.playerId === "b");
    assert.equal(pushed?.hp, STARTING_HP - 1);
    const pushStep = resolved.lastResolution?.steps.find(
      (s) => s.beat === 1 && s.step === "disruption",
    );
    const pushResult = pushStep?.results.find((r) => r.playerId === "a");
    assert.equal(pushResult?.success, true);
    assert.equal(pushResult?.to?.x, CROWN.x + 1);
    // Claim broken even though beat 2 returns b to the Crown — no win this round.
    assert.notEqual(resolved.winnerId, "b");
    assert.equal(resolved.status, "active");
    assert.equal(pushed?.x, CROWN.x);
    assert.equal(resolved.crownClaimPlayerId, "b");
    assert.equal(resolved.claimWinsAtRound, 2);
  });

  it("shifts a displaced fighter's later move instead of cancelling it", () => {
    // b pushes a from (2,3) to (2,2). a's east step follows to (3,2).
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 2, 3), fighter("b", 2, 4)],
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "move", to: { x: 3, y: 3 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "push", to: { x: 2, y: 3 } } });
    state = lockAll(state, 0);
    const resolved = resolveRound(state, 0);
    const moved = resolved.fighters.find((f) => f.playerId === "a");
    assert.equal(moved?.x, 3);
    assert.equal(moved?.y, 2);
    const move = resolved.lastResolution?.steps.find(
      (step) => step.beat === 1 && step.step === "movement",
    );
    const result = move?.results.find((entry) => entry.playerId === "a");
    assert.equal(result?.success, true);
    assert.deepEqual(result?.to, { x: 3, y: 2 });
  });

  it("shifts a displaced fighter's attack onto the tile relative to the new position", () => {
    // a aimed east at (3,3). After being pushed south, the strike lands on (3,2).
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 2, 3), fighter("b", 2, 4), fighter("c", 3, 2)],
      plans: {
        a: { beat1: null, beat2: null, locked: false },
        b: { beat1: null, beat2: null, locked: false },
        c: { beat1: null, beat2: null, locked: false },
      },
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "attack", to: { x: 3, y: 3 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "push", to: { x: 2, y: 3 } } });
    state = savePlayerPlan(state, "c", { beat1: { type: "pass" } });
    state = lockAll(state, 0);
    const resolved = resolveRound(state, 0);
    assert.equal(resolved.fighters.find((f) => f.playerId === "c")?.hp, STARTING_HP - 1);
    const attack = resolved.lastResolution?.steps.find(
      (step) => step.beat === 1 && step.step === "damage",
    );
    const result = attack?.results.find((entry) => entry.playerId === "a");
    assert.equal(result?.success, true);
    assert.equal(result?.targetId, "c");
    assert.deepEqual(result?.to, { x: 3, y: 2 });
  });

  it("shifts the next beat's aim by the earlier displacement", () => {
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 2, 3), fighter("b", 2, 4), fighter("c", 3, 2)],
      plans: {
        a: { beat1: null, beat2: null, locked: false },
        b: { beat1: null, beat2: null, locked: false },
        c: { beat1: null, beat2: null, locked: false },
      },
    };
    state = savePlayerPlan(state, "a", {
      beat1: { type: "pass" },
      beat2: { type: "push", to: { x: 3, y: 3 } },
    });
    state = savePlayerPlan(state, "b", { beat1: { type: "push", to: { x: 2, y: 3 } } });
    state = savePlayerPlan(state, "c", { beat1: { type: "pass" }, beat2: { type: "pass" } });
    state = lockAll(state, 0);
    const resolved = resolveRound(state, 0);
    // a is pushed to (2,2), then beat 2 pushes c from the shifted tile (3,2) onward to (4,2).
    assert.equal(resolved.fighters.find((f) => f.playerId === "a")?.y, 2);
    assert.equal(resolved.fighters.find((f) => f.playerId === "c")?.x, 4);
    assert.equal(resolved.fighters.find((f) => f.playerId === "c")?.y, 2);
  });

  it("keeps a queued step after a push on that same beat", () => {
    // North to (2,2), then west to (1,2). Beat 2 pushes a west onto (1,2);
    // the west step still happens from there, onto (0,2).
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 2, 3), fighter("b", 3, 2)],
    };
    state = savePlayerPlan(state, "a", {
      beat1: { type: "move", to: { x: 2, y: 2 } },
      beat2: { type: "move", to: { x: 1, y: 2 } },
    });
    state = savePlayerPlan(state, "b", {
      beat1: { type: "pass" },
      beat2: { type: "push", to: { x: 2, y: 2 } },
    });
    state = lockAll(state, 0);
    const resolved = resolveRound(state, 0);
    const moved = resolved.fighters.find((f) => f.playerId === "a");
    assert.equal(moved?.x, 0);
    assert.equal(moved?.y, 2);
    const move = resolved.lastResolution?.steps.find(
      (step) => step.beat === 2 && step.step === "movement",
    );
    const result = move?.results.find((entry) => entry.playerId === "a");
    assert.equal(result?.success, true);
    assert.deepEqual(result?.to, { x: 0, y: 2 });
  });

  it("keeps the next beat's direction when an earlier push leaves the first step blocked", () => {
    // Pushed west on beat 1. The north step's adjusted tile is occupied, so it
    // fails, and the later west step is taken from the pushed cell instead.
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 2, 3), fighter("b", 3, 3), fighter("c", 1, 2)],
      plans: {
        a: { beat1: null, beat2: null, locked: false },
        b: { beat1: null, beat2: null, locked: false },
        c: { beat1: null, beat2: null, locked: false },
      },
    };
    state = savePlayerPlan(state, "a", {
      beat1: { type: "move", to: { x: 2, y: 2 } },
      beat2: { type: "move", to: { x: 1, y: 2 } },
    });
    state = savePlayerPlan(state, "b", {
      beat1: { type: "push", to: { x: 2, y: 3 } },
      beat2: { type: "pass" },
    });
    state = savePlayerPlan(state, "c", {
      beat1: { type: "pass" },
      beat2: { type: "pass" },
    });
    state = lockAll(state, 0);
    const resolved = resolveRound(state, 0);
    const moved = resolved.fighters.find((f) => f.playerId === "a");
    assert.equal(moved?.x, 0);
    assert.equal(moved?.y, 3);
  });

  it("still fails an adapted step when the new tile is occupied", () => {
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 2, 3), fighter("b", 3, 2), fighter("c", 0, 2)],
      plans: {
        a: { beat1: null, beat2: null, locked: false },
        b: { beat1: null, beat2: null, locked: false },
        c: { beat1: null, beat2: null, locked: false },
      },
    };
    state = savePlayerPlan(state, "a", {
      beat1: { type: "move", to: { x: 2, y: 2 } },
      beat2: { type: "move", to: { x: 1, y: 2 } },
    });
    state = savePlayerPlan(state, "b", {
      beat1: { type: "pass" },
      beat2: { type: "push", to: { x: 2, y: 2 } },
    });
    state = savePlayerPlan(state, "c", {
      beat1: { type: "pass" },
      beat2: { type: "pass" },
    });
    state = lockAll(state, 0);
    const resolved = resolveRound(state, 0);
    const moved = resolved.fighters.find((f) => f.playerId === "a");
    assert.equal(moved?.x, 1);
    assert.equal(moved?.y, 2);
    const move = resolved.lastResolution?.steps.find(
      (step) => step.beat === 2 && step.step === "movement",
    );
    const result = move?.results.find((entry) => entry.playerId === "a");
    assert.equal(result?.success, false);
    assert.equal(result?.reason, "Destination was occupied");
  });

  it("lists speculative plan actions including occupied and empty tiles", () => {
    const state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 2, 3), fighter("b", 3, 3)],
    };
    const beat1 = listLegalPlanActions(state, "a", 1);
    // Move onto the occupied neighbor is allowed (they may be pushed away first).
    assert.equal(beat1.some((a) => a.type === "move" && a.to.x === 3 && a.to.y === 3), true);
    // Attack/push an empty adjacent tile is allowed (someone may end up there).
    assert.equal(beat1.some((a) => a.type === "attack" && a.to.x === 2 && a.to.y === 2), true);
    assert.equal(beat1.some((a) => a.type === "push" && a.to.x === 2 && a.to.y === 2), true);

    const withPlan = savePlayerPlan(state, "a", { beat1: { type: "move", to: { x: 2, y: 2 } } });
    const beat2 = listLegalPlanActions(withPlan, "a", 2, withPlan.plans.a);
    assert.equal(beat2.some((a) => a.type === "move" && a.to.x === 2 && a.to.y === 1), true);
    assert.equal(beat2.some((a) => a.type === "attack" && a.to.x === 3 && a.to.y === 2), true);
  });

  it("awards last standing immediately after a lethal attack", () => {
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 2, 2), { ...fighter("b", 2, 3), hp: 1 }],
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "attack", to: { x: 2, y: 3 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "pass" } });
    state = lockPlayerPlan(state, "a");
    state = lockPlayerPlan(state, "b");
    const resolved = resolveRound(state, 0);
    assert.equal(resolved.status, "active");
    assert.equal(resolved.winnerId, null);
    assert.equal(resolved.isDraw, false);
    assert.equal(resolved.arenaWins.a, 1);
    assert.equal(resolved.arena, 2);
    assert.equal(resolved.round, 1);
    assert.equal(resolved.lastResolution?.endedArena, true);
    assert.equal(resolved.lastResolution?.arenaWinnerId, "a");
    assert.equal(resolved.fighters.find((fighter) => fighter.playerId === "b")?.hp, STARTING_HP);
    // Match-long charges persist into the next arena.
    assert.equal(resolved.fighters.find((f) => f.playerId === "a")?.abilityCharges.attack, 19);
    assert.equal(resolved.fighters.find((f) => f.playerId === "a")?.abilityCharges.move, 20);
  });

  it("lets Scythe Hit reach two tiles away and refreshes its per-round uses", () => {
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 2, 2), fighter("b", 4, 2)],
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "scythe_hit", to: { x: 4, y: 2 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "pass" } });
    state = lockPlayerPlan(state, "a");
    state = lockPlayerPlan(state, "b");
    const resolved = resolveRound(state, 0);
    assert.equal(resolved.fighters.find((f) => f.playerId === "b")?.hp, STARTING_HP - 1);
    const damage = resolved.lastResolution?.steps.find(
      (step) => step.beat === 1 && step.step === "damage",
    );
    assert.equal(damage?.results.find((r) => r.playerId === "a")?.success, true);
    // Per-round cap refreshes when the next planning round opens.
    assert.equal(resolved.fighters.find((f) => f.playerId === "a")?.abilityCharges.scythe_hit, 2);
    assert.equal(resolved.fighters.find((f) => f.playerId === "a")?.abilityCharges.attack, 20);
  });

  it("lets Hammer Swing damage and shove an adjacent foe", () => {
    let state: MatchState = {
      ...baseState(),
      fighters: [
        {
          ...fighter("a", 2, 2),
          characterId: "smith",
          abilityCharges: {
            push: 20,
            move: 20,
            attack: 20,
            scythe_hit: 0,
            seed_heal: 0,
            hammer_swing: 2,
            hot_coal: 2,
          },
        },
        fighter("b", 3, 2),
      ],
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "hammer_swing", to: { x: 3, y: 2 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "pass" } });
    state = lockPlayerPlan(state, "a");
    state = lockPlayerPlan(state, "b");
    const resolved = resolveRound(state, 0);
    const target = resolved.fighters.find((f) => f.playerId === "b");
    assert.equal(target?.hp, STARTING_HP - 1);
    assert.equal(target?.x, 4);
    assert.equal(target?.y, 2);
  });

  it("burns fighters who end the round on Hot Coal and ages the coal out", () => {
    let state: MatchState = {
      ...baseState(),
      fighters: [
        {
          ...fighter("a", 2, 2),
          characterId: "smith",
          abilityCharges: {
            push: 20,
            move: 20,
            attack: 20,
            scythe_hit: 0,
            seed_heal: 0,
            hammer_swing: 2,
            hot_coal: 2,
          },
        },
        { ...fighter("b", 3, 3), hp: STARTING_HP },
      ],
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "hot_coal", to: { x: 3, y: 2 } } });
    state = savePlayerPlan(state, "b", { beat1: { type: "pass" } });
    state = lockPlayerPlan(state, "a");
    state = lockPlayerPlan(state, "b");
    state = resolveRound(state, 0);
    assert.equal(
      state.effects.some((e) => e.type === "hot_coal" && e.x === 3 && e.y === 2),
      true,
    );

    state = {
      ...state,
      fighters: [
        { ...fighter("a", 0, 0), characterId: "smith" },
        { ...fighter("b", 3, 2), hp: STARTING_HP },
      ],
      effects: [
        {
          id: "coal-test",
          type: "hot_coal",
          x: 3,
          y: 2,
          ownerId: "a",
          turnsRemaining: 1,
        },
      ],
      plans: {
        a: { beat1: null, beat2: null, locked: false },
        b: { beat1: null, beat2: null, locked: false },
      },
      phase: "planning",
      status: "active",
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "pass" } });
    state = savePlayerPlan(state, "b", { beat1: { type: "pass" } });
    state = lockPlayerPlan(state, "a");
    state = lockPlayerPlan(state, "b");
    const resolved = resolveRound(state, 0);
    assert.equal(resolved.fighters.find((f) => f.playerId === "b")?.hp, STARTING_HP - 1);
    assert.equal(resolved.effects.some((e) => e.type === "hot_coal"), false);
  });

  it("plants Seed Heal and heals the fighter who walks over it", () => {
    let state: MatchState = {
      ...baseState(),
      fighters: [fighter("a", 2, 2), fighter("b", 5, 5)],
    };
    state = savePlayerPlan(state, "a", {
      beat1: { type: "seed_heal", to: { x: 3, y: 2 } },
      beat2: { type: "pass" },
    });
    state = savePlayerPlan(state, "b", { beat1: { type: "pass" }, beat2: { type: "pass" } });
    state = lockPlayerPlan(state, "a");
    state = lockPlayerPlan(state, "b");
    state = resolveRound(state, 0);
    assert.equal(state.effects.some((e) => e.x === 3 && e.y === 2), true);
    // Per-round Seed Heal refreshes for the next planning round.
    assert.equal(state.fighters.find((f) => f.playerId === "a")?.abilityCharges.seed_heal, 2);

    state = {
      ...state,
      fighters: [
        fighter("a", 2, 2),
        { ...fighter("b", 3, 3), hp: STARTING_HP - 1 },
      ],
      effects: [{ id: "seed-test", type: "seed_heal", x: 3, y: 2, ownerId: "a" }],
      plans: {
        a: { beat1: null, beat2: null, locked: false },
        b: { beat1: null, beat2: null, locked: false },
      },
      phase: "planning",
      status: "active",
    };
    state = savePlayerPlan(state, "a", { beat1: { type: "pass" } });
    state = savePlayerPlan(state, "b", { beat1: { type: "move", to: { x: 3, y: 2 } } });
    state = lockPlayerPlan(state, "a");
    state = lockPlayerPlan(state, "b");
    const resolved = resolveRound(state, 0);
    assert.equal(resolved.fighters.find((f) => f.playerId === "b")?.hp, STARTING_HP);
    assert.equal(resolved.effects.length, 0);
    const move = resolved.lastResolution?.steps.find(
      (step) => step.beat === 1 && step.step === "movement",
    );
    assert.equal(move?.results.find((r) => r.playerId === "b")?.heal, 1);
  });
});

function baseState(): MatchState {
  return {
    status: "active",
    phase: "planning",
    fighters: [fighter("a", 1, 1), fighter("b", 6, 6)],
    round: 1,
    planningDeadlineAt: new Date(60_000).toISOString(),
    plans: {
      a: { beat1: null, beat2: null, locked: false },
      b: { beat1: null, beat2: null, locked: false },
    },
    arena: 1,
    arenaWins: { a: 0, b: 0 },
    effects: [],
    crownClaimPlayerId: null,
    claimWinsAtRound: null,
    winnerId: null,
    isDraw: false,
    lastResolution: null,
    eventLog: [],
  };
}

function fighter(playerId: string, x: number, y: number) {
  return {
    playerId,
    displayName: playerId.toUpperCase(),
    seat: playerId.charCodeAt(0) - "a".charCodeAt(0),
    x,
    y,
    hp: STARTING_HP,
    characterId: "farmer" as const,
    abilityCharges: {
      push: 20,
      move: 20,
      attack: 20,
      scythe_hit: 2,
      seed_heal: 2,
      hammer_swing: 0,
      hot_coal: 0,
    },
  };
}

function passRound(state: MatchState, _now: number): MatchState {
  let next = state;
  for (const fighter of state.fighters.filter((f) => f.hp > 0)) {
    next = savePlayerPlan(next, fighter.playerId, {
      beat1: { type: "pass" },
      beat2: { type: "pass" },
    });
  }
  return next;
}

function lockAll(state: MatchState, _now: number): MatchState {
  let next = state;
  for (const fighter of state.fighters.filter((f) => f.hp > 0)) {
    next = lockPlayerPlan(next, fighter.playerId);
  }
  return next;
}
