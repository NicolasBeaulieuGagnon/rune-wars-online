import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  isOnBoard,
  isOrthogonalAdjacent,
  manhattanDistance,
  orthogonalNeighbors,
  type BoardCell,
} from "./board-rules.ts";
import { CHARACTER_IDS, type CharacterId } from "./kits.ts";
import { MAX_PLAYERS } from "./lobby-rules.ts";
import type { PlannedAction } from "./match-rules.ts";

export const BOT_STYLES = ["brawler", "warden", "trickster"] as const;
export type BotStyle = (typeof BOT_STYLES)[number];

export const BOT_STYLE_LABELS: Record<BotStyle, string> = {
  brawler: "Brawler",
  warden: "Warden",
  trickster: "Trickster",
};

/** Filled in seat order. A short table gets the first styles; a full table gets none. */
export const BOT_ROSTER: readonly {
  style: BotStyle;
  displayName: string;
  blurb: string;
}[] = [
  {
    style: "brawler",
    displayName: "Rook",
    blurb: "Closes in and attacks the nearest fighter",
  },
  {
    style: "warden",
    displayName: "Vesper",
    blurb: "Takes the Crown and holds it",
  },
  {
    style: "trickster",
    displayName: "Sable",
    blurb: "Shoves fighters aside, then slips away",
  },
];

const CROWN_CELL: BoardCell = {
  x: Math.floor(BOARD_WIDTH / 2),
  y: Math.floor(BOARD_HEIGHT / 2),
};

export interface BotFighter {
  playerId: string;
  displayName: string;
  seat: number;
  x: number;
  y: number;
  hp: number;
  characterId?: CharacterId;
  botStyle?: BotStyle | null;
}

export interface SeatedPlayer {
  id: string;
  displayName: string;
  seat: number;
  characterId: CharacterId;
  botStyle: BotStyle | null;
}

/** Ids stay unique across lobbies. Style is the last segment. */
export function botPlayerId(lobbyCode: string, style: BotStyle): string {
  return `bot:${lobbyCode}:${style}`;
}

export function botStyleFromPlayerId(playerId: string): BotStyle | null {
  const match = /^bot:[^:]+:(brawler|warden|trickster)$/.exec(playerId);
  if (match?.[1] === "brawler" || match?.[1] === "warden" || match?.[1] === "trickster") {
    return match[1];
  }
  return null;
}

export function isBotStyle(value: string): value is BotStyle {
  return (BOT_STYLES as readonly string[]).includes(value);
}

/**
 * Humans keep their seats. Open seats are filled, lowest first, with the
 * roster in order so a match always starts at four fighters.
 */
export function seatBots(
  lobbyCode: string,
  players: readonly {
    id: string;
    displayName: string;
    seat: number;
    characterId?: CharacterId | null;
  }[],
  nextInt: (upperBound: number) => number = defaultNextInt,
): SeatedPlayer[] {
  const takenSeats = new Set(players.map((player) => player.seat));
  const takenNames = new Set(players.map((player) => player.displayName.toLowerCase()));
  const seated: SeatedPlayer[] = players.map((player) => ({
    id: player.id,
    displayName: player.displayName,
    seat: player.seat,
    characterId: player.characterId ?? "farmer",
    botStyle: null,
  }));

  let rosterIndex = 0;
  for (let seat = 0; seat < MAX_PLAYERS && rosterIndex < BOT_ROSTER.length; seat += 1) {
    if (takenSeats.has(seat)) continue;
    const bot = BOT_ROSTER[rosterIndex];
    rosterIndex += 1;
    if (!bot) break;
    const displayName = uniqueBotName(bot.displayName, seat, takenNames);
    takenNames.add(displayName.toLowerCase());
    const characterId = CHARACTER_IDS[nextInt(CHARACTER_IDS.length)] ?? "farmer";
    seated.push({
      id: botPlayerId(lobbyCode, bot.style),
      displayName,
      seat,
      characterId,
      botStyle: bot.style,
    });
  }

  return seated.sort((left, right) => left.seat - right.seat);
}

function defaultNextInt(upperBound: number): number {
  return Math.floor(Math.random() * upperBound);
}

export function chooseBotPlan(
  fighters: readonly BotFighter[],
  fighter: BotFighter,
): { beat1: PlannedAction; beat2: PlannedAction } {
  const style = fighter.botStyle;
  if (!style) return { beat1: { type: "pass" }, beat2: { type: "pass" } };

  const beat1 = chooseBeat(fighters, fighter, style);
  const after = projectAction(fighters, fighter.playerId, beat1);
  const moved = after.find((candidate) => candidate.playerId === fighter.playerId) ?? fighter;
  const beat2 =
    style === "trickster" && beat1.type === "push"
      ? tricksterSlip(after, { ...moved, botStyle: style }, beat1.to)
      : chooseBeat(after, { ...moved, botStyle: style }, style);
  return { beat1, beat2 };
}

function chooseBeat(
  fighters: readonly BotFighter[],
  self: BotFighter,
  style: BotStyle,
): PlannedAction {
  if (style === "brawler") return brawlerBeat(fighters, self);
  if (style === "warden") return wardenBeat(fighters, self);
  return tricksterBeat(fighters, self);
}

/** Step toward the nearest fighter and strike. A Crown shove is the one push they bother with. */
function brawlerBeat(fighters: readonly BotFighter[], self: BotFighter): PlannedAction {
  const enemies = livingOthers(fighters, self.playerId);
  const nearest = nearestEnemy(self, enemies);
  if (!nearest) return { type: "pass" };

  const adjacent = enemies.filter((enemy) => isOrthogonalAdjacent(self, enemy));
  if (adjacent.length > 0) {
    const crownTarget = [...adjacent]
      .filter((enemy) => onCrown(enemy) && pushLanding(self, enemy, fighters))
      .sort((left, right) => left.seat - right.seat)[0];
    if (crownTarget) return { type: "push", to: { x: crownTarget.x, y: crownTarget.y } };

    const target = [...adjacent].sort((left, right) => left.hp - right.hp || left.seat - right.seat)[0];
    if (!target) return { type: "pass" };
    return strike(self, target);
  }

  if ((self.characterId ?? "farmer") === "farmer") {
    const reach = enemies
      .filter((enemy) => manhattanDistance(self, enemy) <= 2)
      .sort((left, right) => left.hp - right.hp || left.seat - right.seat)[0];
    if (reach && !isOrthogonalAdjacent(self, reach)) {
      return { type: "scythe_hit", to: { x: reach.x, y: reach.y } };
    }
  }

  const step = stepToward(self, nearest, fighters, self.playerId);
  if (!step) return { type: "pass" };
  return { type: "move", to: step };
}

function strike(self: BotFighter, target: BotFighter): PlannedAction {
  if ((self.characterId ?? "farmer") === "smith") {
    return { type: "hammer_swing", to: { x: target.x, y: target.y } };
  }
  return { type: "attack", to: { x: target.x, y: target.y } };
}

/** Path to the Crown. Shove whoever is standing on it, then camp and swat anyone who steps up. */
function wardenBeat(fighters: readonly BotFighter[], self: BotFighter): PlannedAction {
  const enemies = livingOthers(fighters, self.playerId);
  const holder = enemies.find((enemy) => onCrown(enemy));
  if (holder && isOrthogonalAdjacent(self, holder)) {
    if (pushLanding(self, holder, fighters)) {
      return { type: "push", to: { x: holder.x, y: holder.y } };
    }
    return strike(self, holder);
  }

  if (onCrown(self)) {
    const adjacent = enemies.filter((enemy) => isOrthogonalAdjacent(self, enemy));
    const shove = adjacent
      .map((enemy) => ({ enemy, dest: pushLanding(self, enemy, fighters) }))
      .filter((entry): entry is { enemy: BotFighter; dest: BoardCell } => entry.dest !== null)
      .sort(
        (left, right) =>
          manhattanDistance(right.dest, CROWN_CELL) - manhattanDistance(left.dest, CROWN_CELL) ||
          left.enemy.seat - right.enemy.seat,
      )[0];
    if (shove) return { type: "push", to: { x: shove.enemy.x, y: shove.enemy.y } };

    const target = [...adjacent].sort((left, right) => left.hp - right.hp || left.seat - right.seat)[0];
    if (target) return strike(self, target);
    return { type: "pass" };
  }

  const step = stepToward(self, CROWN_CELL, fighters, self.playerId);
  if (step) return { type: "move", to: step };

  const target = [...enemies]
    .filter((enemy) => isOrthogonalAdjacent(self, enemy))
    .sort((left, right) => left.hp - right.hp || left.seat - right.seat)[0];
  if (target) return strike(self, target);
  return { type: "pass" };
}

/** Prefer a legal shove, then leave. Walk in only when nobody is in reach. */
function tricksterBeat(fighters: readonly BotFighter[], self: BotFighter): PlannedAction {
  if (onCrown(self)) {
    const slip = slipAway(fighters, self, [CROWN_CELL]);
    if (slip) return { type: "move", to: slip };
  }

  const enemies = livingOthers(fighters, self.playerId);
  const adjacent = enemies.filter((enemy) => isOrthogonalAdjacent(self, enemy));
  const shove = adjacent
    .map((enemy) => ({ enemy, dest: pushLanding(self, enemy, fighters) }))
    .filter((entry): entry is { enemy: BotFighter; dest: BoardCell } => entry.dest !== null)
    .sort((left, right) => {
      const crownOrder = Number(onCrown(left.enemy)) - Number(onCrown(right.enemy));
      if (crownOrder !== 0) return -crownOrder;
      const distance =
        manhattanDistance(right.dest, CROWN_CELL) - manhattanDistance(left.dest, CROWN_CELL);
      if (distance !== 0) return distance;
      return left.enemy.seat - right.enemy.seat;
    })[0];
  if (shove) return { type: "push", to: { x: shove.enemy.x, y: shove.enemy.y } };

  const wounded = [...adjacent]
    .filter((enemy) => enemy.hp === 1)
    .sort((left, right) => left.seat - right.seat)[0];
  if (wounded) return strike(self, wounded);

  if (adjacent.length > 0) {
    const slip = slipAway(fighters, self, adjacent);
    if (slip) return { type: "move", to: slip };
    const fallback = [...adjacent].sort((left, right) => left.hp - right.hp || left.seat - right.seat)[0];
    if (fallback) return strike(self, fallback);
  }

  const nearest = nearestEnemy(self, enemies);
  if (!nearest) return { type: "pass" };
  const step = stepToward(self, nearest, fighters, self.playerId);
  if (!step) return { type: "pass" };
  return { type: "move", to: step };
}

/** After a shove, step to a free tile farther from where the target was standing. */
function tricksterSlip(
  fighters: readonly BotFighter[],
  self: BotFighter,
  shovedFrom: BoardCell,
): PlannedAction {
  const step = slipAway(fighters, self, [shovedFrom]);
  if (!step || (step.x === shovedFrom.x && step.y === shovedFrom.y)) return { type: "pass" };
  return { type: "move", to: step };
}

function slipAway(
  fighters: readonly BotFighter[],
  self: BotFighter,
  threats: readonly BoardCell[],
): BoardCell | null {
  const options = orthogonalNeighbors(self).filter(
    (cell) => !onCrown(cell) && !occupant(fighters, cell, self.playerId),
  );
  if (options.length === 0 || threats.length === 0) return options[0] ?? null;
  return (
    [...options].sort((left, right) => {
      const distance = threatDistance(right, threats) - threatDistance(left, threats);
      if (distance !== 0) return distance;
      return compareCells(left, right);
    })[0] ?? null
  );
}

function threatDistance(cell: BoardCell, threats: readonly BoardCell[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (const threat of threats) {
    const distance = manhattanDistance(cell, threat);
    if (distance < best) best = distance;
  }
  return best;
}

function stepToward(
  from: BoardCell,
  goal: BoardCell,
  fighters: readonly BotFighter[],
  selfId: string,
): BoardCell | null {
  const here = manhattanDistance(from, goal);
  const improving = orthogonalNeighbors(from).filter((cell) => manhattanDistance(cell, goal) < here);
  if (improving.length === 0) return null;
  const free = improving.filter((cell) => !occupant(fighters, cell, selfId));
  const pool = free.length > 0 ? free : improving;
  return [...pool].sort(compareCells)[0] ?? null;
}

function nearestEnemy(self: BotFighter, enemies: readonly BotFighter[]): BotFighter | null {
  return (
    [...enemies].sort(
      (left, right) =>
        manhattanDistance(self, left) - manhattanDistance(self, right) ||
        left.hp - right.hp ||
        left.seat - right.seat,
    )[0] ?? null
  );
}

function pushLanding(
  actor: BoardCell,
  target: BoardCell,
  fighters: readonly BotFighter[],
): BoardCell | null {
  const destination = {
    x: target.x + (target.x - actor.x),
    y: target.y + (target.y - actor.y),
  };
  if (!isOnBoard(destination)) return null;
  if (occupant(fighters, destination, "")) return null;
  return destination;
}

function projectAction(
  fighters: readonly BotFighter[],
  playerId: string,
  action: PlannedAction,
): BotFighter[] {
  const next = fighters.map((fighter) => ({ ...fighter }));
  const actor = next.find((fighter) => fighter.playerId === playerId && fighter.hp > 0);
  if (!actor || action.type === "pass") return next;

  if (action.type === "move") {
    if (!isOrthogonalAdjacent(actor, action.to)) return next;
    actor.x = action.to.x;
    actor.y = action.to.y;
    return next;
  }

  if (action.type === "seed_heal" || action.type === "hot_coal") return next;

  const inRange =
    action.type === "scythe_hit"
      ? manhattanDistance(actor, action.to) <= 2
      : isOrthogonalAdjacent(actor, action.to);
  if (!inRange) return next;

  const target = next.find(
    (fighter) =>
      fighter.hp > 0 &&
      fighter.playerId !== playerId &&
      fighter.x === action.to.x &&
      fighter.y === action.to.y,
  );
  if (!target) return next;

  if (action.type === "attack" || action.type === "scythe_hit") {
    target.hp -= 1;
    if (target.hp <= 0) {
      target.hp = 0;
      target.x = -1;
      target.y = -1;
    }
    return next;
  }

  if (action.type === "hammer_swing") {
    target.hp -= 1;
    if (target.hp <= 0) {
      target.hp = 0;
      target.x = -1;
      target.y = -1;
      return next;
    }
    const destination = pushLanding(actor, target, next);
    if (destination) {
      target.x = destination.x;
      target.y = destination.y;
    }
    return next;
  }

  const destination = pushLanding(actor, target, next);
  if (!destination) return next;
  target.hp -= onCrown(target) ? 1 : 0;
  if (target.hp <= 0) {
    target.hp = 0;
    target.x = -1;
    target.y = -1;
  } else {
    target.x = destination.x;
    target.y = destination.y;
  }
  return next;
}

function livingOthers(fighters: readonly BotFighter[], selfId: string): BotFighter[] {
  return fighters.filter((fighter) => fighter.hp > 0 && fighter.playerId !== selfId);
}

function occupant(
  fighters: readonly BotFighter[],
  cell: BoardCell,
  selfId: string,
): BotFighter | null {
  return (
    fighters.find(
      (fighter) =>
        fighter.hp > 0 &&
        fighter.playerId !== selfId &&
        fighter.x === cell.x &&
        fighter.y === cell.y,
    ) ?? null
  );
}

function onCrown(cell: BoardCell): boolean {
  return cell.x === CROWN_CELL.x && cell.y === CROWN_CELL.y;
}

function compareCells(left: BoardCell, right: BoardCell): number {
  if (left.x !== right.x) return left.x - right.x;
  return left.y - right.y;
}

function uniqueBotName(base: string, seat: number, taken: ReadonlySet<string>): string {
  const candidates = [base, `${base} ${seat + 1}`, `Bot ${seat + 1}`];
  for (const candidate of candidates) {
    if (candidate.length <= 20 && !taken.has(candidate.toLowerCase())) return candidate;
  }
  return `Bot ${seat + 1}`;
}
