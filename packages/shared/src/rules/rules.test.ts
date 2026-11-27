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
  ACTIONS_PER_TURN,
  CROWN,
  STARTING_HP,
  applyMatchAction,
  createMatchState,
  listLegalActions,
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

describe("match rules", () => {
  const players = [
    { id: "a", displayName: "Ada", seat: 0 },
    { id: "b", displayName: "Bea", seat: 1 },
    { id: "c", displayName: "Cid", seat: 2 },
    { id: "d", displayName: "Dee", seat: 3 },
  ];

  it("randomizes turn order and corner spawns independently", () => {
    let calls = 0;
    const nextInt = (upperBound: number) => {
      calls += 1;
      return calls % upperBound;
    };
    const state = createMatchState(players, nextInt);
    assert.equal(state.fighters.length, 4);
    assert.equal(new Set(state.turnOrder).size, 4);
    assert.equal(state.fighters.every((fighter) => fighter.hp === STARTING_HP), true);
    assert.equal(
      new Set(state.fighters.map((fighter) => `${fighter.x},${fighter.y}`)).size,
      4,
    );
    for (const fighter of state.fighters) {
      const corner =
        (fighter.x === 0 || fighter.x === 6) && (fighter.y === 0 || fighter.y === 6);
      assert.equal(corner, true);
    }
  });

  it("claims the crown on turn start and wins on the next turn start", () => {
    let state: MatchState = {
      status: "active",
      fighters: [fighter("a", CROWN.x, CROWN.y), fighter("b", 0, 0)],
      turnOrder: ["a", "b"],
      activePlayerId: "a",
      actionsRemaining: ACTIONS_PER_TURN,
      crownClaimPlayerId: "a",
      winnerId: null,
    };

    state = applyMatchAction(state, "a", { type: "endTurn" });
    assert.equal(state.activePlayerId, "b");
    assert.equal(state.crownClaimPlayerId, "a");

    state = applyMatchAction(state, "b", { type: "endTurn" });
    assert.equal(state.status, "finished");
    assert.equal(state.winnerId, "a");
  });

  it("sets the crown claim when a turn starts on the crown", () => {
    const state = createMatchState(
      [
        { id: "a", displayName: "Ada", seat: 0 },
        { id: "b", displayName: "Bea", seat: 1 },
      ],
      () => 0,
    );
    const claimed: MatchState = {
      ...state,
      fighters: state.fighters.map((fighter, index) =>
        index === 0 ? { ...fighter, x: CROWN.x, y: CROWN.y } : { ...fighter, x: 0, y: 0 },
      ),
      turnOrder: ["a", "b"],
      activePlayerId: "a",
      crownClaimPlayerId: null,
    };
    const after = applyMatchAction(
      {
        ...claimed,
        activePlayerId: "b",
        actionsRemaining: ACTIONS_PER_TURN,
      },
      "b",
      { type: "endTurn" },
    );
    assert.equal(after.activePlayerId, "a");
    assert.equal(after.crownClaimPlayerId, "a");
    assert.equal(after.status, "active");
  });

  it("resets the crown claim when pushed off the crown and deals one damage", () => {
    let state: MatchState = {
      status: "active",
      fighters: [
        fighter("a", CROWN.x - 1, CROWN.y),
        fighter("b", CROWN.x, CROWN.y),
        fighter("c", 0, 0),
      ],
      turnOrder: ["a", "b", "c"],
      activePlayerId: "a",
      actionsRemaining: ACTIONS_PER_TURN,
      crownClaimPlayerId: "b",
      winnerId: null,
    };

    state = applyMatchAction(state, "a", { type: "push", targetId: "b" });
    const pushed = state.fighters.find((fighter) => fighter.playerId === "b");
    assert.equal(pushed?.x, CROWN.x + 1);
    assert.equal(pushed?.y, CROWN.y);
    assert.equal(pushed?.hp, STARTING_HP - 1);
    assert.equal(state.crownClaimPlayerId, null);
  });

  it("allows repeating an action and ends the turn after the second action", () => {
    let state: MatchState = {
      status: "active",
      fighters: [fighter("a", 1, 1), fighter("b", 6, 6)],
      turnOrder: ["a", "b"],
      activePlayerId: "a",
      actionsRemaining: ACTIONS_PER_TURN,
      crownClaimPlayerId: null,
      winnerId: null,
    };

    state = applyMatchAction(state, "a", { type: "move", to: { x: 2, y: 1 } });
    assert.equal(state.actionsRemaining, 1);
    assert.equal(state.activePlayerId, "a");

    state = applyMatchAction(state, "a", { type: "move", to: { x: 3, y: 1 } });
    assert.equal(state.activePlayerId, "b");
    assert.equal(state.actionsRemaining, ACTIONS_PER_TURN);
  });

  it("lists legal orthogonal moves, attacks, and pushes", () => {
    const state: MatchState = {
      status: "active",
      fighters: [
        fighter("a", 3, 3),
        fighter("b", 3, 4),
        fighter("c", 0, 0),
      ],
      turnOrder: ["a", "b", "c"],
      activePlayerId: "a",
      actionsRemaining: ACTIONS_PER_TURN,
      crownClaimPlayerId: null,
      winnerId: null,
    };

    const actions = listLegalActions(state, "a");
    assert.equal(actions.some((action) => action.type === "endTurn"), true);
    assert.equal(
      actions.some((action) => action.type === "move" && action.to.x === 3 && action.to.y === 2),
      true,
    );
    assert.equal(actions.some((action) => action.type === "attack" && action.targetId === "b"), true);
    assert.equal(actions.some((action) => action.type === "push" && action.targetId === "b"), true);
  });

  it("removes a fighter at 0 HP and awards last standing", () => {
    let state: MatchState = {
      status: "active",
      fighters: [fighter("a", 2, 2), { ...fighter("b", 2, 3), hp: 1 }],
      turnOrder: ["a", "b"],
      activePlayerId: "a",
      actionsRemaining: ACTIONS_PER_TURN,
      crownClaimPlayerId: null,
      winnerId: null,
    };

    state = applyMatchAction(state, "a", { type: "attack", targetId: "b" });
    assert.equal(state.status, "finished");
    assert.equal(state.winnerId, "a");
    assert.equal(state.fighters.find((fighter) => fighter.playerId === "b")?.hp, 0);
  });

  it("skips eliminated fighters when advancing turns", () => {
    let state: MatchState = {
      status: "active",
      fighters: [
        fighter("a", 1, 1),
        { ...fighter("b", -1, -1), hp: 0 },
        fighter("c", 5, 5),
      ],
      turnOrder: ["a", "b", "c"],
      activePlayerId: "a",
      actionsRemaining: ACTIONS_PER_TURN,
      crownClaimPlayerId: null,
      winnerId: null,
    };

    state = applyMatchAction(state, "a", { type: "endTurn" });
    assert.equal(state.activePlayerId, "c");
  });
});

function fighter(playerId: string, x: number, y: number) {
  return {
    playerId,
    displayName: playerId.toUpperCase(),
    seat: playerId.charCodeAt(0) - "a".charCodeAt(0),
    x,
    y,
    hp: STARTING_HP,
  };
}
