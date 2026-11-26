import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cellsWithin, isOnBoard } from "./board-rules.ts";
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
  it("keeps steps on the board and off the origin", () => {
    assert.equal(isOnBoard({ x: 7, y: 7 }), true);
    assert.equal(isOnBoard({ x: 8, y: 0 }), false);

    const steps = cellsWithin({ x: 0, y: 0 }, 1);
    assert.deepEqual(steps, [
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
    ]);
  });
});
