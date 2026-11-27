import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  isOnBoard,
  isOrthogonalAdjacent,
  orthogonalNeighbors,
  type BoardCell,
} from "./board-rules.ts";

export const STARTING_HP = 6;
export const ACTIONS_PER_TURN = 2;
export const MIN_MATCH_PLAYERS = 2;
export const MATCH_UPDATED_EVENT = "match.updated";

export const CROWN: BoardCell = {
  x: Math.floor(BOARD_WIDTH / 2),
  y: Math.floor(BOARD_HEIGHT / 2),
};

export const CORNER_SPAWNS: readonly BoardCell[] = [
  { x: 0, y: 0 },
  { x: BOARD_WIDTH - 1, y: 0 },
  { x: 0, y: BOARD_HEIGHT - 1 },
  { x: BOARD_WIDTH - 1, y: BOARD_HEIGHT - 1 },
];

export type MatchStatus = "active" | "finished";

export interface MatchFighter {
  playerId: string;
  displayName: string;
  seat: number;
  x: number;
  y: number;
  hp: number;
}

export interface MatchState {
  status: MatchStatus;
  fighters: MatchFighter[];
  turnOrder: string[];
  activePlayerId: string;
  actionsRemaining: number;
  crownClaimPlayerId: string | null;
  winnerId: string | null;
}

export type MatchAction =
  | { type: "move"; to: BoardCell }
  | { type: "push"; targetId: string }
  | { type: "attack"; targetId: string }
  | { type: "endTurn" };

export interface MatchPlayerSeed {
  id: string;
  displayName: string;
  seat: number;
}

export class MatchRulesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MatchRulesError";
  }
}

/** `nextInt` returns an integer in `[0, upperBound)`. */
export function createMatchState(
  players: readonly MatchPlayerSeed[],
  nextInt: (upperBound: number) => number,
): MatchState {
  if (players.length < MIN_MATCH_PLAYERS || players.length > CORNER_SPAWNS.length) {
    throw new MatchRulesError(`Need ${MIN_MATCH_PLAYERS}–${CORNER_SPAWNS.length} fighters to start`);
  }

  const bySeat = [...players].sort((left, right) => left.seat - right.seat);
  const spawns = shuffle([...CORNER_SPAWNS], nextInt).slice(0, bySeat.length);
  const fighters: MatchFighter[] = bySeat.map((player, index) => {
    const spawn = spawns[index];
    if (!spawn) throw new MatchRulesError("Missing corner spawn");
    return {
      playerId: player.id,
      displayName: player.displayName,
      seat: player.seat,
      x: spawn.x,
      y: spawn.y,
      hp: STARTING_HP,
    };
  });

  const turnOrder = shuffle(
    players.map((player) => player.id),
    nextInt,
  );
  const first = turnOrder[0];
  if (!first) throw new MatchRulesError("Turn order is empty");

  return beginTurn({
    status: "active",
    fighters,
    turnOrder,
    activePlayerId: first,
    actionsRemaining: ACTIONS_PER_TURN,
    crownClaimPlayerId: null,
    winnerId: null,
  });
}

export function applyMatchAction(
  state: MatchState,
  playerId: string,
  action: MatchAction,
): MatchState {
  if (state.status !== "active") {
    throw new MatchRulesError("This match is already finished");
  }
  if (state.activePlayerId !== playerId) {
    throw new MatchRulesError("It is not your turn");
  }
  if (action.type !== "endTurn" && state.actionsRemaining < 1) {
    throw new MatchRulesError("No actions remaining");
  }

  const actor = requireAliveFighter(state, playerId);

  switch (action.type) {
    case "endTurn":
      return advanceTurn(state);
    case "move":
      return spendAction(moveFighter(state, actor, action.to));
    case "push":
      return spendAction(pushFighter(state, actor, action.targetId));
    case "attack":
      return spendAction(attackFighter(state, actor, action.targetId));
    default: {
      const neverAction: never = action;
      throw new MatchRulesError(`Unknown action ${(neverAction as MatchAction).type}`);
    }
  }
}

export function listLegalActions(state: MatchState, playerId: string): MatchAction[] {
  if (state.status !== "active" || state.activePlayerId !== playerId) return [];
  const actor = aliveFighter(state, playerId);
  if (!actor) return [];

  const actions: MatchAction[] = [{ type: "endTurn" }];
  if (state.actionsRemaining < 1) return actions;

  for (const cell of orthogonalNeighbors(actor)) {
    if (!occupantAt(state, cell)) actions.push({ type: "move", to: cell });
  }

  for (const neighbor of orthogonalNeighbors(actor)) {
    const target = occupantAt(state, neighbor);
    if (!target) continue;
    actions.push({ type: "attack", targetId: target.playerId });
    if (pushDestination(actor, target) && !occupantAt(state, pushDestination(actor, target)!)) {
      actions.push({ type: "push", targetId: target.playerId });
    }
  }

  return actions;
}

export function isAlive(fighter: MatchFighter): boolean {
  return fighter.hp > 0;
}

export function isOnCrown(fighter: Pick<MatchFighter, "x" | "y">): boolean {
  return fighter.x === CROWN.x && fighter.y === CROWN.y;
}

export function matchChannel(code: string): string {
  return `match:${code}`;
}

export function canStartMatch(playerCount: number, hostPlayerId: string, requesterId: string): boolean {
  return requesterId === hostPlayerId && playerCount >= MIN_MATCH_PLAYERS && playerCount <= CORNER_SPAWNS.length;
}

function spendAction(state: MatchState): MatchState {
  if (state.status !== "active") return state;
  const remaining = state.actionsRemaining - 1;
  if (remaining <= 0) return advanceTurn({ ...state, actionsRemaining: 0 });
  return { ...state, actionsRemaining: remaining };
}

function advanceTurn(state: MatchState): MatchState {
  if (state.status !== "active") return state;
  const index = state.turnOrder.indexOf(state.activePlayerId);
  const nextIndex = index < 0 ? 0 : (index + 1) % state.turnOrder.length;
  const nextId = state.turnOrder[nextIndex];
  if (!nextId) throw new MatchRulesError("Turn order is empty");
  return beginTurn({
    ...state,
    activePlayerId: nextId,
    actionsRemaining: ACTIONS_PER_TURN,
  });
}

function beginTurn(state: MatchState): MatchState {
  const standing = state.fighters.filter(isAlive);
  if (standing.length <= 1) {
    return {
      ...state,
      status: "finished",
      winnerId: standing[0]?.playerId ?? null,
      actionsRemaining: 0,
      crownClaimPlayerId: null,
    };
  }

  const activePlayerId = nextLivingPlayer(state.turnOrder, state.activePlayerId, state.fighters);
  const fighter = requireAliveFighter({ ...state, activePlayerId }, activePlayerId);

  if (isOnCrown(fighter)) {
    if (state.crownClaimPlayerId === activePlayerId) {
      return {
        ...state,
        activePlayerId,
        status: "finished",
        winnerId: activePlayerId,
        actionsRemaining: 0,
      };
    }
    return {
      ...state,
      activePlayerId,
      actionsRemaining: ACTIONS_PER_TURN,
      crownClaimPlayerId: activePlayerId,
    };
  }

  return {
    ...state,
    activePlayerId,
    actionsRemaining: ACTIONS_PER_TURN,
  };
}

function moveFighter(state: MatchState, actor: MatchFighter, to: BoardCell): MatchState {
  if (!isOrthogonalAdjacent(actor, to)) {
    throw new MatchRulesError("Move must be one orthogonal step");
  }
  if (occupantAt(state, to)) {
    throw new MatchRulesError("That tile is occupied");
  }

  const leftCrown = isOnCrown(actor);
  const fighters = state.fighters.map((fighter) =>
    fighter.playerId === actor.playerId ? { ...fighter, x: to.x, y: to.y } : fighter,
  );
  const crownClaimPlayerId =
    leftCrown && state.crownClaimPlayerId === actor.playerId ? null : state.crownClaimPlayerId;

  return { ...state, fighters, crownClaimPlayerId };
}

function pushFighter(state: MatchState, actor: MatchFighter, targetId: string): MatchState {
  const target = requireAliveFighter(state, targetId);
  if (target.playerId === actor.playerId) {
    throw new MatchRulesError("Cannot push yourself");
  }
  if (!isOrthogonalAdjacent(actor, target)) {
    throw new MatchRulesError("Push target must be orthogonally adjacent");
  }

  const destination = pushDestination(actor, target);
  if (!destination) {
    throw new MatchRulesError("Push would leave the board");
  }
  if (occupantAt(state, destination)) {
    throw new MatchRulesError("Push destination is occupied");
  }

  const leftCrown = isOnCrown(target);
  let hp = target.hp;
  if (leftCrown) hp -= 1;

  const fighters = state.fighters.map((fighter) => {
    if (fighter.playerId !== target.playerId) return fighter;
    if (hp <= 0) return { ...fighter, hp: 0, x: -1, y: -1 };
    return { ...fighter, x: destination.x, y: destination.y, hp };
  });

  let crownClaimPlayerId = state.crownClaimPlayerId;
  if (leftCrown && crownClaimPlayerId === target.playerId) {
    crownClaimPlayerId = null;
  }

  return finishIfLastStanding({ ...state, fighters, crownClaimPlayerId });
}

function attackFighter(state: MatchState, actor: MatchFighter, targetId: string): MatchState {
  const target = requireAliveFighter(state, targetId);
  if (target.playerId === actor.playerId) {
    throw new MatchRulesError("Cannot attack yourself");
  }
  if (!isOrthogonalAdjacent(actor, target)) {
    throw new MatchRulesError("Attack target must be orthogonally adjacent");
  }

  const hp = target.hp - 1;
  const fighters = state.fighters.map((fighter) => {
    if (fighter.playerId !== target.playerId) return fighter;
    if (hp <= 0) return { ...fighter, hp: 0, x: -1, y: -1 };
    return { ...fighter, hp };
  });

  let crownClaimPlayerId = state.crownClaimPlayerId;
  if (hp <= 0 && crownClaimPlayerId === target.playerId) {
    crownClaimPlayerId = null;
  }

  return finishIfLastStanding({ ...state, fighters, crownClaimPlayerId });
}

function finishIfLastStanding(state: MatchState): MatchState {
  const standing = state.fighters.filter(isAlive);
  if (standing.length <= 1) {
    return {
      ...state,
      status: "finished",
      winnerId: standing[0]?.playerId ?? null,
      actionsRemaining: 0,
      crownClaimPlayerId: null,
    };
  }
  return state;
}

function pushDestination(actor: BoardCell, target: BoardCell): BoardCell | null {
  const destination = {
    x: target.x + (target.x - actor.x),
    y: target.y + (target.y - actor.y),
  };
  return isOnBoard(destination) ? destination : null;
}

function nextLivingPlayer(
  turnOrder: readonly string[],
  fromPlayerId: string,
  fighters: readonly MatchFighter[],
): string {
  const start = turnOrder.indexOf(fromPlayerId);
  const offset = start < 0 ? 0 : start;
  for (let step = 0; step < turnOrder.length; step += 1) {
    const candidate = turnOrder[(offset + step) % turnOrder.length];
    if (!candidate) continue;
    if (fighters.some((fighter) => fighter.playerId === candidate && isAlive(fighter))) {
      return candidate;
    }
  }
  throw new MatchRulesError("No living fighters remain");
}

function occupantAt(state: MatchState, cell: BoardCell): MatchFighter | null {
  return (
    state.fighters.find(
      (fighter) => isAlive(fighter) && fighter.x === cell.x && fighter.y === cell.y,
    ) ?? null
  );
}

function aliveFighter(state: MatchState, playerId: string): MatchFighter | null {
  const fighter = state.fighters.find((candidate) => candidate.playerId === playerId) ?? null;
  return fighter && isAlive(fighter) ? fighter : null;
}

function requireAliveFighter(state: MatchState, playerId: string): MatchFighter {
  const fighter = aliveFighter(state, playerId);
  if (!fighter) throw new MatchRulesError("That fighter is not on the board");
  return fighter;
}

function shuffle<T>(items: readonly T[], nextInt: (upperBound: number) => number): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = nextInt(index + 1);
    const current = copy[index];
    const swap = copy[swapIndex];
    if (current === undefined || swap === undefined) {
      throw new MatchRulesError("Shuffle received an out-of-range index");
    }
    copy[index] = swap;
    copy[swapIndex] = current;
  }
  return copy;
}
