import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  chooseBotPlan,
  seatBots,
  type BotFighter,
  type BotStyle,
} from "./bots.ts";
import {
  CROWN,
  MatchRulesError,
  createMatchState,
  lockPlayerPlan,
  maybeResolveRound,
  savePlayerPlan,
} from "./match-rules.ts";

describe("bot seating", () => {
  it("fills open seats in roster order and leaves a full table alone", () => {
    const solo = seatBots("ABCDEF", [{ id: "p1", displayName: "Ada", seat: 0 }]);
    assert.deepEqual(
      solo.map((player) => [player.seat, player.displayName, player.botStyle]),
      [
        [0, "Ada", null],
        [1, "Rook", "brawler"],
        [2, "Vesper", "warden"],
        [3, "Sable", "trickster"],
      ],
    );
    assert.equal(solo[1]?.id, "bot:ABCDEF:brawler");

    const paired = seatBots("ABCDEF", [
      { id: "p1", displayName: "Ada", seat: 0 },
      { id: "p2", displayName: "Bea", seat: 2 },
    ]);
    assert.deepEqual(
      paired.map((player) => player.botStyle),
      [null, "brawler", null, "warden"],
    );

    const full = seatBots("ABCDEF", [
      { id: "p1", displayName: "Ada", seat: 0 },
      { id: "p2", displayName: "Bea", seat: 1 },
      { id: "p3", displayName: "Cid", seat: 2 },
      { id: "p4", displayName: "Dee", seat: 3 },
    ]);
    assert.deepEqual(
      full.map((player) => player.botStyle),
      [null, null, null, null],
    );
  });

  it("renames a bot when a human already took that name", () => {
    const seated = seatBots("ABCDEF", [{ id: "p1", displayName: "Rook", seat: 0 }]);
    const brawler = seated.find((player) => player.botStyle === "brawler");
    assert.equal(brawler?.displayName, "Rook 2");
  });
});

describe("bot plans", () => {
  it("gives each style a different answer in the same spot", () => {
    const enemy = fighter("foe", "Foe", 1, 3, 2, 3);
    const self = (style: BotStyle) => fighter("bot", "Bot", 0, 2, 2, 3, style);

    assert.deepEqual(chooseBotPlan([self("brawler"), enemy], self("brawler")).beat1, {
      type: "attack",
      to: { x: 3, y: 2 },
    });
    assert.deepEqual(chooseBotPlan([self("warden"), enemy], self("warden")).beat1, {
      type: "move",
      to: { x: 2, y: 3 },
    });
    const trick = chooseBotPlan([self("trickster"), enemy], self("trickster"));
    assert.deepEqual(trick.beat1, { type: "push", to: { x: 3, y: 2 } });
    assert.deepEqual(trick.beat2, { type: "move", to: { x: 1, y: 2 } });
  });

  it("has the brawler strike the weakest neighbor", () => {
    const self = fighter("bot", "Rook", 0, CROWN.x, CROWN.y, 3, "brawler");
    const weak = fighter("weak", "Weak", 1, CROWN.x + 1, CROWN.y, 1);
    const tough = fighter("tough", "Tough", 2, CROWN.x, CROWN.y + 1, 3);
    const plan = chooseBotPlan([self, weak, tough], self);
    assert.deepEqual(plan.beat1, { type: "attack", to: { x: weak.x, y: weak.y } });
  });

  it("has the warden shove the Crown holder and then step onto it", () => {
    const self = fighter("bot", "Vesper", 0, CROWN.x - 1, CROWN.y, 3, "warden");
    const holder = fighter("holder", "Holder", 1, CROWN.x, CROWN.y, 3);
    const plan = chooseBotPlan([self, holder], self);
    assert.deepEqual(plan.beat1, { type: "push", to: { x: CROWN.x, y: CROWN.y } });
    assert.deepEqual(plan.beat2, { type: "move", to: { x: CROWN.x, y: CROWN.y } });
  });

  it("has the warden hold the Crown once they are standing on it", () => {
    const self = fighter("bot", "Vesper", 0, CROWN.x, CROWN.y, 3, "warden");
    const threat = fighter("foe", "Foe", 1, CROWN.x + 1, CROWN.y, 3);
    const plan = chooseBotPlan([self, threat], self);
    assert.deepEqual(plan.beat1, { type: "push", to: { x: threat.x, y: threat.y } });
    assert.deepEqual(plan.beat2, { type: "pass" });
  });

  it("has the trickster shove whoever is on the Crown", () => {
    const self = fighter("bot", "Sable", 0, CROWN.x - 1, CROWN.y, 3, "trickster");
    const holder = fighter("holder", "Holder", 1, CROWN.x, CROWN.y, 3);
    const other = fighter("other", "Other", 2, CROWN.x - 1, CROWN.y + 1, 3);
    const plan = chooseBotPlan([self, holder, other], self);
    assert.deepEqual(plan.beat1, { type: "push", to: { x: CROWN.x, y: CROWN.y } });
  });

  it("locks bot plans at the open and again on the next round", () => {
    const roster = seatBots("ABCDEF", [{ id: "p1", displayName: "Ada", seat: 0 }]);
    let state = createMatchState(roster, () => 0, 0);
    const brawlerId = "bot:ABCDEF:brawler";
    assert.equal(state.plans[brawlerId]?.locked, true);
    assert.equal(state.plans.p1?.locked, false);
    assert.notDeepEqual(state.plans[brawlerId]?.beat1, { type: "pass" });
    assert.equal(state.eventLog[0]?.message.includes("Rook (Brawler)"), true);

    assert.throws(() => savePlayerPlan(state, brawlerId, { beat1: { type: "pass" } }), MatchRulesError);

    state = lockPlayerPlan(state, "p1");
    const next = maybeResolveRound(state, 0);
    assert.equal(next.round, 2);
    assert.equal(next.plans[brawlerId]?.locked, true);
    assert.equal(next.plans.p1?.locked, false);
    assert.equal(next.status, "active");
  });

  it("plays a bot-only board through to a winner without waiting", () => {
    const roster = seatBots("ABCDEF", [{ id: "human", displayName: "Ada", seat: 0 }]);
    const opened = createMatchState(roster, () => 0, 0);
    const state = {
      ...opened,
      fighters: opened.fighters.map((fighter) =>
        fighter.playerId === "human" ? { ...fighter, hp: 0, x: -1, y: -1 } : fighter,
      ),
    };
    let finished = state;
    let guard = 0;
    while (finished.status !== "finished" && guard < 40) {
      finished = {
        ...finished,
        fighters: finished.fighters.map((fighter) =>
          fighter.playerId === "human" ? { ...fighter, hp: 0, x: -1, y: -1 } : fighter,
        ),
        planningDeadlineAt: new Date(0).toISOString(),
      };
      finished = maybeResolveRound(finished, 1);
      guard += 1;
    }
    assert.equal(finished.status, "finished");
    assert.equal(finished.isDraw, false);
    assert.ok(finished.winnerId);
    assert.equal(finished.arenaWins[finished.winnerId], 3);
  });
});

function fighter(
  playerId: string,
  displayName: string,
  seat: number,
  x: number,
  y: number,
  hp: number,
  botStyle: BotStyle | null = null,
): BotFighter {
  return { playerId, displayName, seat, x, y, hp, characterId: "farmer", botStyle };
}
