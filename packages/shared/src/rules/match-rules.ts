import {
  ABILITIES,
  HOT_COAL_TURNS,
  type AbilityId,
} from "./abilities.ts";
import { BOT_STYLE_LABELS, chooseBotPlan, type BotStyle } from "./bots.ts";
import {
  kitAbilityCharges,
  type CharacterId,
} from "./kits.ts";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  isOnBoard,
  isOrthogonalAdjacent,
  manhattanDistance,
  orthogonalNeighbors,
  type BoardCell,
} from "./board-rules.ts";

export const STARTING_HP = 3;
/** Two or more fighters stepped onto one tile. Both stay put. */
export const COLLIDING_MOVE_REASON = "Multiple fighters moved to the same tile";
export const ACTIONS_PER_ROUND = 2;
/** @deprecated Use ACTIONS_PER_ROUND — kept for older imports during the planning cutover. */
export const ACTIONS_PER_TURN = ACTIONS_PER_ROUND;
export const MIN_MATCH_PLAYERS = 2;
export const MATCH_UPDATED_EVENT = "match.updated";
export const EARLY_PLANNING_MS = 60_000;
export const LATE_PLANNING_MS = 5 * 60_000;
export const EARLY_PLANNING_ROUNDS = 2;
/** First fighter to take this many arenas wins the match. */
export const ARENA_WINS_REQUIRED = 3;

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
export type MatchPhase = "planning" | "finished";
export type BeatIndex = 1 | 2;

/** Resolution pipeline within each beat. */
export const ABILITY_CATEGORIES = [
  "disruption",
  "movement",
  "enhancer",
  "damage",
  "special",
] as const;

export type AbilityCategory = (typeof ABILITY_CATEGORIES)[number];
export type ResolutionStep = AbilityCategory;

export const ABILITY_CATEGORY_LABELS: Record<AbilityCategory, string> = {
  disruption: "Disruption",
  movement: "Movement",
  enhancer: "Enhancements",
  damage: "Damage",
  special: "Specials",
};

export type AbilityCharges = Record<AbilityId, number>;

export interface MatchFighter {
  playerId: string;
  displayName: string;
  seat: number;
  x: number;
  y: number;
  hp: number;
  characterId: CharacterId;
  /** Remaining charges keyed by ability id. */
  abilityCharges: AbilityCharges;
  /** Set for lobby-filled bots. Humans are null. */
  botStyle?: BotStyle | null;
}

export type PlannedAction =
  | { type: "pass" }
  | { type: "move"; to: BoardCell }
  | { type: "push"; to: BoardCell }
  | { type: "attack"; to: BoardCell }
  | { type: "scythe_hit"; to: BoardCell }
  | { type: "seed_heal"; to: BoardCell }
  | { type: "hammer_swing"; to: BoardCell }
  | { type: "hot_coal"; to: BoardCell };

export type BoardEffect =
  | {
      id: string;
      type: "seed_heal";
      x: number;
      y: number;
      ownerId: string;
    }
  | {
      id: string;
      type: "hot_coal";
      x: number;
      y: number;
      ownerId: string;
      turnsRemaining: number;
    };

/** Concrete plan actions available today, keyed by category. */
export const ACTIONS_BY_CATEGORY: Record<AbilityCategory, readonly PlannedAction["type"][]> = {
  disruption: ["push"],
  movement: ["move"],
  enhancer: ["seed_heal"],
  damage: ["attack", "scythe_hit", "hammer_swing"],
  special: ["hot_coal"],
};

export function categoryOfAction(action: PlannedAction): AbilityCategory | null {
  if (action.type === "pass") return null;
  return ABILITIES[action.type as AbilityId]?.category ?? null;
}

export function emptyAbilityCharges(characterId: CharacterId = "farmer"): AbilityCharges {
  return kitAbilityCharges(characterId);
}

export interface PlayerPlan {
  beat1: PlannedAction | null;
  beat2: PlannedAction | null;
  locked: boolean;
}

export interface ActionResult {
  playerId: string;
  action: PlannedAction;
  success: boolean;
  reason: string | null;
  from: BoardCell | null;
  to: BoardCell | null;
  targetId: string | null;
  damage: number;
  heal: number;
}

export interface BeatStepLog {
  beat: BeatIndex;
  step: ResolutionStep;
  results: ActionResult[];
  /** Board after this step (and after removing fighters at 0 HP for push/attack). */
  fighters: MatchFighter[];
}

export interface ResolutionLog {
  round: number;
  /** Arena this resolution belonged to. */
  arena: number;
  /** True when this resolution ended the arena (win or draw). */
  endedArena: boolean;
  /** Set when the arena ended with a winner. Null on a draw or a continuing round. */
  arenaWinnerId: string | null;
  openingFighters: MatchFighter[];
  plans: Record<string, { beat1: PlannedAction; beat2: PlannedAction }>;
  steps: BeatStepLog[];
}

export interface MatchEvent {
  id: string;
  round: number;
  message: string;
}

/** Persisted match blob (includes private plans). */
export interface MatchState {
  status: MatchStatus;
  phase: MatchPhase;
  fighters: MatchFighter[];
  /** Arena index, starting at 1. Resets the board, not the series. */
  arena: number;
  /** Arena wins keyed by player id. First to ARENA_WINS_REQUIRED takes the match. */
  arenaWins: Record<string, number>;
  round: number;
  planningDeadlineAt: string | null;
  plans: Record<string, PlayerPlan>;
  /** Placeable board effects such as Seed Heal. */
  effects: BoardEffect[];
  crownClaimPlayerId: string | null;
  /** Round number at whose end the current crown claim wins if still held on the Crown. */
  claimWinsAtRound: number | null;
  winnerId: string | null;
  isDraw: boolean;
  lastResolution: ResolutionLog | null;
  eventLog: MatchEvent[];
}

/** Client-facing state: own plan only; others' orders stay hidden. */
export interface MatchClientState {
  status: MatchStatus;
  phase: MatchPhase;
  fighters: MatchFighter[];
  arena: number;
  arenaWins: Record<string, number>;
  round: number;
  planningDeadlineAt: string | null;
  readyPlayerIds: string[];
  yourPlan: PlayerPlan | null;
  effects: BoardEffect[];
  crownClaimPlayerId: string | null;
  claimWinsAtRound: number | null;
  winnerId: string | null;
  isDraw: boolean;
  lastResolution: ResolutionLog | null;
  eventLog: MatchEvent[];
}

export interface MatchPlayerSeed {
  id: string;
  displayName: string;
  seat: number;
  characterId?: CharacterId;
  botStyle?: BotStyle | null;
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
  nowMs: number = Date.now(),
): MatchState {
  if (players.length < MIN_MATCH_PLAYERS || players.length > CORNER_SPAWNS.length) {
    throw new MatchRulesError(`Need ${MIN_MATCH_PLAYERS}–${CORNER_SPAWNS.length} fighters to start`);
  }

  const bySeat = [...players].sort((left, right) => left.seat - right.seat);
  const spawns = shuffle([...CORNER_SPAWNS], nextInt).slice(0, bySeat.length);
  const fighters: MatchFighter[] = bySeat.map((player, index) => {
    const spawn = spawns[index];
    if (!spawn) throw new MatchRulesError("Missing corner spawn");
    const characterId = player.characterId ?? "farmer";
    return {
      playerId: player.id,
      displayName: player.displayName,
      seat: player.seat,
      x: spawn.x,
      y: spawn.y,
      hp: STARTING_HP,
      characterId,
      abilityCharges: emptyAbilityCharges(characterId),
      botStyle: player.botStyle ?? null,
    };
  });

  const plans: Record<string, PlayerPlan> = {};
  const arenaWins: Record<string, number> = {};
  for (const fighter of fighters) {
    plans[fighter.playerId] = emptyPlan();
    arenaWins[fighter.playerId] = 0;
  }

  return sealBotPlans({
    status: "active",
    phase: "planning",
    fighters,
    arena: 1,
    arenaWins,
    round: 1,
    planningDeadlineAt: new Date(nowMs + planningDurationMs(1)).toISOString(),
    plans,
    effects: [],
    crownClaimPlayerId: null,
    claimWinsAtRound: null,
    winnerId: null,
    isDraw: false,
    lastResolution: null,
    eventLog: [
      {
        id: "start",
        round: 1,
        message: `Arena opens · ${fighters.map(rosterLabel).join(", ")} take the corners`,
      },
    ],
  });
}

/** Lock a fresh plan for every living bot that has not locked yet. Humans are left alone. */
export function sealBotPlans(state: MatchState): MatchState {
  if (state.status !== "active" || state.phase !== "planning") return state;

  let plans = state.plans;
  let changed = false;
  for (const fighter of state.fighters) {
    if (!fighter.botStyle || !isAlive(fighter)) continue;
    if (plans[fighter.playerId]?.locked) continue;
    const chosen = chooseBotPlan(state.fighters, fighter);
    plans = {
      ...plans,
      [fighter.playerId]: { beat1: chosen.beat1, beat2: chosen.beat2, locked: true },
    };
    changed = true;
  }
  if (!changed) return state;
  return { ...state, plans };
}

export function planningDurationMs(round: number): number {
  return round <= EARLY_PLANNING_ROUNDS ? EARLY_PLANNING_MS : LATE_PLANNING_MS;
}

export function emptyPlan(): PlayerPlan {
  return { beat1: null, beat2: null, locked: false };
}

export function toClientMatchState(state: MatchState, viewerId: string): MatchClientState {
  const yourPlan = state.plans[viewerId] ?? null;
  return {
    status: state.status,
    phase: state.phase,
    fighters: state.fighters,
    arena: state.arena,
    arenaWins: state.arenaWins,
    round: state.round,
    planningDeadlineAt: state.planningDeadlineAt,
    readyPlayerIds: readyPlayerIds(state),
    yourPlan,
    effects: state.effects,
    crownClaimPlayerId: state.crownClaimPlayerId,
    claimWinsAtRound: state.claimWinsAtRound,
    winnerId: state.winnerId,
    isDraw: state.isDraw,
    lastResolution: state.lastResolution,
    eventLog: state.eventLog,
  };
}

export function readyPlayerIds(state: MatchState): string[] {
  return survivingFighters(state)
    .filter((fighter) => state.plans[fighter.playerId]?.locked)
    .map((fighter) => fighter.playerId);
}

export function allSurvivorsLocked(state: MatchState): boolean {
  const survivors = survivingFighters(state);
  if (survivors.length === 0) return true;
  return survivors.every((fighter) => state.plans[fighter.playerId]?.locked);
}

export function savePlayerPlan(
  state: MatchState,
  playerId: string,
  patch: { beat1?: PlannedAction | null; beat2?: PlannedAction | null },
): MatchState {
  assertPlanning(state, playerId);
  const current = state.plans[playerId] ?? emptyPlan();
  if (current.locked) {
    throw new MatchRulesError("Plan is locked in");
  }

  const nextPlan: PlayerPlan = {
    beat1: patch.beat1 !== undefined ? patch.beat1 : current.beat1,
    beat2: patch.beat2 !== undefined ? patch.beat2 : current.beat2,
    locked: false,
  };

  if (nextPlan.beat1) assertPlanActionShape(nextPlan.beat1);
  if (nextPlan.beat2) assertPlanActionShape(nextPlan.beat2);

  const fighter = state.fighters.find((candidate) => candidate.playerId === playerId);
  if (fighter) assertPlanCharges(fighter, nextPlan);

  return {
    ...state,
    plans: { ...state.plans, [playerId]: nextPlan },
  };
}

export function lockPlayerPlan(state: MatchState, playerId: string): MatchState {
  assertPlanning(state, playerId);
  const current = state.plans[playerId] ?? emptyPlan();
  if (current.locked) return state;

  return {
    ...state,
    plans: {
      ...state.plans,
      [playerId]: { ...current, locked: true },
    },
  };
}

/**
 * Resolve the current planning round if every survivor is locked, or the deadline has passed.
 * Returns the same state reference when resolution should not run yet.
 */
/** Safety cap when only bots are left and each of their plans is already locked. */
const BOT_ONLY_RESOLVE_CAP = 24;

export function maybeResolveRound(state: MatchState, nowMs: number): MatchState {
  return resolveIfReady(state, nowMs, 0);
}

function resolveIfReady(state: MatchState, nowMs: number, hops: number): MatchState {
  if (state.status !== "active" || state.phase !== "planning") return state;

  const survivors = survivingFighters(state);
  if (survivors.length <= 1) {
    return awardStandingWithoutFight(state, nowMs);
  }

  const deadlineMs = state.planningDeadlineAt ? Date.parse(state.planningDeadlineAt) : Number.NaN;
  const timedOut = Number.isFinite(deadlineMs) && nowMs >= deadlineMs;
  if (!timedOut && !allSurvivorsLocked(state)) return state;

  const resolved = resolveRound(state, nowMs);
  if (
    hops < BOT_ONLY_RESOLVE_CAP &&
    resolved.status === "active" &&
    resolved.phase === "planning" &&
    allSurvivorsLocked(resolved)
  ) {
    return resolveIfReady(resolved, nowMs, hops + 1);
  }
  return resolved;
}

export function resolveRound(state: MatchState, nowMs: number = Date.now()): MatchState {
  if (state.status !== "active" || state.phase !== "planning") {
    throw new MatchRulesError("No planning round to resolve");
  }

  const revealedPlans: ResolutionLog["plans"] = {};
  for (const fighter of survivingFighters(state)) {
    const plan = state.plans[fighter.playerId] ?? emptyPlan();
    revealedPlans[fighter.playerId] = {
      beat1: plan.beat1 ?? { type: "pass" },
      beat2: plan.beat2 ?? { type: "pass" },
    };
  }

  const openingFighters = cloneFighters(state.fighters);
  const names = nameIndex(state.fighters);
  const priorClaimId = state.crownClaimPlayerId;
  const resolution = (steps: BeatStepLog[], outcome?: ArenaOutcome): ResolutionLog => ({
    round: state.round,
    arena: state.arena,
    endedArena: Boolean(outcome),
    arenaWinnerId: outcome && !outcome.isDraw ? outcome.winnerId : null,
    openingFighters,
    plans: revealedPlans,
    steps,
  });

  let board = cloneFighters(state.fighters);
  let effects = cloneEffects(state.effects);
  let crownClaimPlayerId = state.crownClaimPlayerId;
  let claimWinsAtRound = state.claimWinsAtRound;
  let claimBrokenThisRound = false;
  let claimBrokenName: string | null = null;
  const steps: BeatStepLog[] = [];

  const trackCrownLeave = (before: MatchFighter, after: MatchFighter): void => {
    if (
      crownClaimPlayerId === before.playerId &&
      isOnCrown(before) &&
      !isOnCrown(after)
    ) {
      crownClaimPlayerId = null;
      claimWinsAtRound = null;
      claimBrokenThisRound = true;
      claimBrokenName = before.displayName;
    }
  };

  const finishWith = (
    next: MatchState,
    extraMessages: string[] = [],
    outcome?: ArenaOutcome,
  ): MatchState => {
    const log = resolution(steps, outcome);
    const messages = [
      `Round ${state.round} resolves`,
      ...describeResolutionSteps(log, names),
      ...(claimBrokenName ? [`${claimBrokenName} loses the Crown claim`] : []),
      ...extraMessages,
    ];
    const roundEvents = messages.map((message, index) =>
      eventEntry(state, state.eventLog.length + index, message),
    );
    const stamped: MatchState = {
      ...next,
      lastResolution: log,
      eventLog: [...state.eventLog, ...roundEvents],
    };
    if (!outcome) return stamped;
    return applyArenaOutcome(stamped, outcome, nowMs, names);
  };

  for (const beat of [1, 2] as const) {
    for (const category of ABILITY_CATEGORIES) {
      if (category === "disruption") {
        const pushLog = resolvePushes(board, revealedPlans, beat, openingFighters);
        steps.push(pushLog.step);
        for (const result of pushLog.step.results) {
          if (!result.success || !result.targetId) continue;
          const before = board.find((fighter) => fighter.playerId === result.targetId);
          if (!before || !result.to) continue;
          const afterHp = Math.max(0, before.hp - result.damage);
          trackCrownLeave(before, {
            ...before,
            x: afterHp <= 0 ? -1 : result.to.x,
            y: afterHp <= 0 ? -1 : result.to.y,
            hp: afterHp,
          });
        }
        board = spendCharges(pushLog.fighters, pushLog.step.results);
        crownClaimPlayerId = clearClaimIfDead(board, crownClaimPlayerId);
        if (crownClaimPlayerId === null) claimWinsAtRound = null;
      } else if (category === "movement") {
        const moveLog = resolveMoves(board, revealedPlans, beat, openingFighters, effects);
        steps.push(moveLog.step);
        for (const result of moveLog.step.results) {
          if (!result.success || !result.to) continue;
          const before = board.find((fighter) => fighter.playerId === result.playerId);
          if (!before) continue;
          trackCrownLeave(before, { ...before, x: result.to.x, y: result.to.y });
        }
        board = spendCharges(moveLog.fighters, moveLog.step.results);
        effects = moveLog.effects;
      } else if (category === "enhancer") {
        const enhanceLog = resolveEnhancers(board, revealedPlans, beat, openingFighters, effects);
        steps.push(enhanceLog.step);
        board = spendCharges(enhanceLog.fighters, enhanceLog.step.results);
        effects = enhanceLog.effects;
      } else if (category === "damage") {
        const attackLog = resolveAttacks(board, revealedPlans, beat, openingFighters);
        steps.push(attackLog.step);
        for (const result of attackLog.step.results) {
          if (!result.success || !result.targetId || !result.to) continue;
          if (result.action.type !== "hammer_swing") continue;
          const before = board.find((fighter) => fighter.playerId === result.targetId);
          if (!before) continue;
          trackCrownLeave(before, {
            ...before,
            x: result.to.x,
            y: result.to.y,
            hp: Math.max(0, before.hp - result.damage),
          });
        }
        board = spendCharges(attackLog.fighters, attackLog.step.results);
        crownClaimPlayerId = clearClaimIfDead(board, crownClaimPlayerId);
        if (crownClaimPlayerId === null) claimWinsAtRound = null;
      } else if (category === "special") {
        const specialLog = resolveSpecials(board, revealedPlans, beat, openingFighters, effects);
        steps.push(specialLog.step);
        board = spendCharges(specialLog.fighters, specialLog.step.results);
        effects = specialLog.effects;
      } else {
        steps.push({
          beat,
          step: category,
          results: [],
          fighters: cloneFighters(board),
        });
      }

      if (category === "disruption" || category === "damage") {
        const outcome = arenaOutcome(board);
        if (outcome) {
          return finishWith(
            {
              ...state,
              fighters: board,
              effects,
              crownClaimPlayerId: null,
              claimWinsAtRound: null,
              winnerId: null,
              isDraw: false,
            },
            [],
            outcome,
          );
        }
      }
    }
  }

  // End of round: Hot Coal burns anyone still standing on it, then ages out.
  const coalTick = tickHotCoals(board, effects);
  board = coalTick.fighters;
  effects = coalTick.effects;
  if (coalTick.messages.length > 0) {
    // Messages are folded into finishWith extras below via coalTick.
  }
  crownClaimPlayerId = clearClaimIfDead(board, crownClaimPlayerId);
  if (crownClaimPlayerId === null) claimWinsAtRound = null;
  {
    const coalOutcome = arenaOutcome(board);
    if (coalOutcome) {
      return finishWith(
        {
          ...state,
          fighters: board,
          effects,
          crownClaimPlayerId: null,
          claimWinsAtRound: null,
          winnerId: null,
          isDraw: false,
        },
        coalTick.messages,
        coalOutcome,
      );
    }
  }

  const living = board.filter(isAlive);
  const fallen = arenaOutcome(board);
  if (fallen) {
    return finishWith(
      {
        ...state,
        fighters: board,
        effects,
        crownClaimPlayerId: null,
        claimWinsAtRound: null,
        winnerId: null,
        isDraw: false,
      },
      [],
      fallen,
    );
  }

  // Crown: stay through both beats of the claim-win round → victory.
  if (
    crownClaimPlayerId &&
    claimWinsAtRound === state.round &&
    !claimBrokenThisRound
  ) {
    const claimant = living.find((fighter) => fighter.playerId === crownClaimPlayerId);
    if (claimant && isOnCrown(claimant)) {
      return finishWith(
        {
          ...state,
          fighters: board,
          effects,
          crownClaimPlayerId,
          claimWinsAtRound,
          winnerId: null,
          isDraw: false,
        },
        [`${claimant.displayName} holds the Crown`],
        { winnerId: crownClaimPlayerId, isDraw: false },
      );
    }
  }

  // Finish this round on the Crown to claim it for the next round.
  const extras: string[] = [...coalTick.messages];
  const onCrown = living.find(isOnCrown) ?? null;
  if (onCrown) {
    crownClaimPlayerId = onCrown.playerId;
    claimWinsAtRound = state.round + 1;
    extras.push(
      priorClaimId === onCrown.playerId && !claimBrokenThisRound
        ? `${onCrown.displayName} still holds the Crown`
        : `${onCrown.displayName} claims the Crown`,
    );
  } else {
    if (priorClaimId && !claimBrokenThisRound) {
      extras.push(`${names.get(priorClaimId) ?? "A fighter"} leaves the Crown`);
    }
    crownClaimPlayerId = null;
    claimWinsAtRound = null;
  }

  const nextRound = state.round + 1;
  const nextPlans: Record<string, PlayerPlan> = {};
  for (const fighter of living) {
    nextPlans[fighter.playerId] = emptyPlan();
  }
  board = refreshRoundCharges(board);
  extras.push(`Round ${nextRound} planning begins`);

  return sealBotPlans(
    finishWith(
      {
        ...state,
        status: "active",
        phase: "planning",
        fighters: board,
        effects,
        round: nextRound,
        planningDeadlineAt: new Date(nowMs + planningDurationMs(nextRound)).toISOString(),
        plans: nextPlans,
        crownClaimPlayerId,
        claimWinsAtRound,
        winnerId: null,
        isDraw: false,
      },
      extras,
    ),
  );
}

/**
 * Planning affordances for a slot — speculative, not a guarantee of success.
 * Players may pre-fire into tiles they expect to open or fill after other plans
 * resolve. Beat 2 previews the board after this player's own beat-1 action.
 * Final legality is rechecked at resolution.
 */
export function listLegalPlanActions(
  state: MatchState | MatchClientState,
  playerId: string,
  beat: BeatIndex,
  ownPlan?: PlayerPlan | null,
): PlannedAction[] {
  if (state.status !== "active" || state.phase !== "planning") return [];

  const plan =
    ownPlan ??
    ("yourPlan" in state
      ? state.yourPlan
      : "plans" in state
        ? (state as MatchState).plans[playerId] ?? null
        : null);

  let board = cloneFighters(state.fighters);
  if (beat === 2 && plan?.beat1 && plan.beat1.type !== "pass") {
    board = previewOwnAction(board, playerId, plan.beat1);
  }

  const actor = board.find((fighter) => fighter.playerId === playerId && isAlive(fighter));
  if (!actor) return [];

  const actions: PlannedAction[] = [{ type: "pass" }];
  const queuedOther =
    beat === 1 ? plan?.beat2 ?? null : beat === 2 ? plan?.beat1 ?? null : null;

  for (const cell of orthogonalNeighbors(actor)) {
    // Occupied tiles are allowed — the occupant may be pushed away before Move resolves.
    if (hasCharge(actor, "move", queuedOther, null)) {
      actions.push({ type: "move", to: cell });
    }
    // Empty or occupied: attack/push the tile you expect someone to hold at that step.
    if (hasCharge(actor, "attack", queuedOther, null)) {
      actions.push({ type: "attack", to: cell });
    }
    if (hasCharge(actor, "push", queuedOther, null)) {
      actions.push({ type: "push", to: cell });
    }
  }

  if (hasCharge(actor, "scythe_hit", queuedOther, null)) {
    for (const cell of manhattanCells(actor, 2)) {
      actions.push({ type: "scythe_hit", to: cell });
    }
  }

  if (hasCharge(actor, "hammer_swing", queuedOther, null)) {
    for (const cell of orthogonalNeighbors(actor)) {
      actions.push({ type: "hammer_swing", to: cell });
    }
  }

  if (hasCharge(actor, "seed_heal", queuedOther, null)) {
    for (const cell of seedHealCells(actor)) {
      const blocked = occupantAtFighters(board, cell);
      if (blocked) continue;
      actions.push({ type: "seed_heal", to: cell });
    }
  }

  if (hasCharge(actor, "hot_coal", queuedOther, null)) {
    for (const cell of manhattanCells(actor, 2)) {
      const blocked = occupantAtFighters(board, cell);
      if (blocked) continue;
      actions.push({ type: "hot_coal", to: cell });
    }
  }

  return actions;
}

/** Preview board after applying only this player's planned action (for UI). */
export function previewBoardAfterAction(
  fighters: readonly MatchFighter[],
  playerId: string,
  action: PlannedAction | null,
): MatchFighter[] {
  if (!action || action.type === "pass") return cloneFighters(fighters);
  return previewOwnAction(cloneFighters(fighters), playerId, action);
}

export interface PlanBeatPreview {
  beat: BeatIndex;
  action: PlannedAction;
  /** Actor cell after this beat resolves for them alone. */
  actorAt: BoardCell;
  /** Tile targeted by push/attack, if any. */
  aimAt: BoardCell | null;
}

/** Ghost path for the local player's queued beats (optimistic, own actions only). */
export function previewPlanBeats(
  fighters: readonly MatchFighter[],
  playerId: string,
  plan: PlayerPlan | null | undefined,
): { origin: BoardCell; beats: PlanBeatPreview[] } | null {
  const actor = fighters.find((fighter) => fighter.playerId === playerId && isAlive(fighter));
  if (!actor || !plan) return null;

  const origin = { x: actor.x, y: actor.y };
  const beats: PlanBeatPreview[] = [];
  let board = cloneFighters(fighters);

  const apply = (beat: BeatIndex, action: PlannedAction | null): void => {
    if (!action || action.type === "pass") return;
    board = previewOwnAction(board, playerId, action);
    const next = board.find((fighter) => fighter.playerId === playerId && isAlive(fighter));
    if (!next) return;
    beats.push({
      beat,
      action,
      actorAt: { x: next.x, y: next.y },
      aimAt: action.type === "move" ? null : { x: action.to.x, y: action.to.y },
    });
  };

  apply(1, plan.beat1);
  apply(2, plan.beat2);
  return { origin, beats };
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
  return requesterId === hostPlayerId && playerCount >= 1 && playerCount <= CORNER_SPAWNS.length;
}

export function survivingFighters(state: Pick<MatchState, "fighters">): MatchFighter[] {
  return state.fighters.filter(isAlive);
}

function resolveMoves(
  fighters: MatchFighter[],
  plans: ResolutionLog["plans"],
  beat: BeatIndex,
  opening: readonly MatchFighter[],
  effects: BoardEffect[],
): { fighters: MatchFighter[]; effects: BoardEffect[]; step: BeatStepLog } {
  const snapshot = cloneFighters(fighters);
  const intents: Array<{
    playerId: string;
    action: Extract<PlannedAction, { type: "move" }>;
    from: BoardCell;
    to: BoardCell;
  }> = [];
  const results: ActionResult[] = [];

  for (const [playerId, plan] of Object.entries(plans)) {
    const action = beat === 1 ? plan.beat1 : plan.beat2;
    if (action.type !== "move") continue;
    const actor = snapshot.find((fighter) => fighter.playerId === playerId && isAlive(fighter));
    if (!actor) {
      results.push(failedResult(playerId, action, "Fighter is eliminated"));
      continue;
    }
    if ((actor.abilityCharges?.move ?? 0) <= 0) {
      results.push(failedResult(playerId, action, "No Move charges left", actor));
      continue;
    }
    const to = adaptedAim(opening, actor, playerId, plan, beat, action.to);
    if (!isOrthogonalAdjacent(actor, to)) {
      results.push(failedResult(playerId, action, "Move must be one orthogonal step", actor));
      continue;
    }
    if (occupantAtFighters(snapshot, to)) {
      results.push(failedResult(playerId, action, "Destination was occupied", actor));
      continue;
    }
    intents.push({ playerId, action, from: { x: actor.x, y: actor.y }, to });
  }

  const byDest = new Map<string, string[]>();
  for (const intent of intents) {
    const key = cellKey(intent.to);
    const list = byDest.get(key) ?? [];
    list.push(intent.playerId);
    byDest.set(key, list);
  }

  const blocked = new Set<string>();
  for (const playerIds of byDest.values()) {
    if (playerIds.length > 1) {
      for (const playerId of playerIds) blocked.add(playerId);
    }
  }

  let next = cloneFighters(fighters);
  let nextEffects = cloneEffects(effects);
  for (const intent of intents) {
    if (blocked.has(intent.playerId)) {
      results.push(
        failedResult(
          intent.playerId,
          intent.action,
          COLLIDING_MOVE_REASON,
          intent.from,
        ),
      );
      continue;
    }
    const seed = nextEffects.find(
      (effect) =>
        effect.type === "seed_heal" &&
        effect.x === intent.to.x &&
        effect.y === intent.to.y,
    );
    let heal = 0;
    next = next.map((fighter) => {
      if (fighter.playerId !== intent.playerId) return fighter;
      let hp = fighter.hp;
      if (seed) {
        heal = Math.min(1, STARTING_HP - hp);
        hp = Math.min(STARTING_HP, hp + 1);
      }
      return { ...fighter, x: intent.to.x, y: intent.to.y, hp };
    });
    if (seed) {
      nextEffects = nextEffects.filter((effect) => effect.id !== seed.id);
    }
    results.push({
      playerId: intent.playerId,
      action: intent.action,
      success: true,
      reason: null,
      from: intent.from,
      to: intent.to,
      targetId: null,
      damage: 0,
      heal,
    });
  }

  return {
    fighters: next,
    effects: nextEffects,
    step: { beat, step: "movement", results, fighters: cloneFighters(next) },
  };
}

function resolvePushes(
  fighters: MatchFighter[],
  plans: ResolutionLog["plans"],
  beat: BeatIndex,
  opening: readonly MatchFighter[],
): { fighters: MatchFighter[]; step: BeatStepLog } {
  const snapshot = cloneFighters(fighters);
  type PushIntent = {
    playerId: string;
    action: Extract<PlannedAction, { type: "push" }>;
    from: BoardCell;
    targetId: string;
    destination: BoardCell;
    crownDamage: boolean;
  };
  const candidates: PushIntent[] = [];
  const results: ActionResult[] = [];

  for (const [playerId, plan] of Object.entries(plans)) {
    const action = beat === 1 ? plan.beat1 : plan.beat2;
    if (action.type !== "push") continue;
    const actor = snapshot.find((fighter) => fighter.playerId === playerId && isAlive(fighter));
    if (!actor) {
      results.push(failedResult(playerId, action, "Fighter is eliminated"));
      continue;
    }
    if ((actor.abilityCharges?.push ?? 0) <= 0) {
      results.push(failedResult(playerId, action, "No Push charges left", actor));
      continue;
    }
    const aim = adaptedAim(opening, actor, playerId, plan, beat, action.to);
    const target = occupantAtFighters(snapshot, aim);
    if (!target) {
      results.push(failedResult(playerId, action, "No fighter on the targeted tile", actor));
      continue;
    }
    if (target.playerId === actor.playerId) {
      results.push(failedResult(playerId, action, "Cannot push yourself", actor));
      continue;
    }
    if (!isOrthogonalAdjacent(actor, target)) {
      results.push(
        failedResult(playerId, action, "Push target must be orthogonally adjacent", actor),
      );
      continue;
    }
    const destination = pushDestination(actor, target);
    if (!destination) {
      results.push(failedResult(playerId, action, "Push would leave the board", actor));
      continue;
    }
    if (occupantAtFighters(snapshot, destination)) {
      results.push(failedResult(playerId, action, "Push destination was occupied", actor));
      continue;
    }
    candidates.push({
      playerId,
      action,
      from: { x: actor.x, y: actor.y },
      targetId: target.playerId,
      destination,
      crownDamage: isOnCrown(target),
    });
  }

  const byTarget = new Map<string, PushIntent[]>();
  const byDest = new Map<string, PushIntent[]>();
  for (const intent of candidates) {
    const targetList = byTarget.get(intent.targetId) ?? [];
    targetList.push(intent);
    byTarget.set(intent.targetId, targetList);
    const destKey = cellKey(intent.destination);
    const destList = byDest.get(destKey) ?? [];
    destList.push(intent);
    byDest.set(destKey, destList);
  }

  const cancelled = new Set<string>();
  for (const intents of byTarget.values()) {
    if (intents.length > 1) {
      for (const intent of intents) cancelled.add(intent.playerId);
    }
  }
  for (const intents of byDest.values()) {
    if (intents.length > 1) {
      for (const intent of intents) cancelled.add(intent.playerId);
    }
  }

  let next = cloneFighters(fighters);
  for (const intent of candidates) {
    if (cancelled.has(intent.playerId)) {
      const reason =
        (byTarget.get(intent.targetId)?.length ?? 0) > 1
          ? "Conflicting pushes on the same fighter"
          : "Conflicting pushes to the same destination";
      results.push(failedResult(intent.playerId, intent.action, reason, intent.from));
      continue;
    }

    const damage = intent.crownDamage ? 1 : 0;
    next = next.map((fighter) => {
      if (fighter.playerId !== intent.targetId) return fighter;
      const hp = fighter.hp - damage;
      if (hp <= 0) return { ...fighter, hp: 0, x: -1, y: -1 };
      return { ...fighter, x: intent.destination.x, y: intent.destination.y, hp };
    });
    results.push({
      playerId: intent.playerId,
      action: intent.action,
      success: true,
      reason: null,
      from: intent.from,
      to: intent.destination,
      targetId: intent.targetId,
      damage,
      heal: 0,
    });
  }

  const cleaned = removeDead(next);
  return {
    fighters: cleaned,
    step: { beat, step: "disruption", results, fighters: cloneFighters(cleaned) },
  };
}

function resolveEnhancers(
  fighters: MatchFighter[],
  plans: ResolutionLog["plans"],
  beat: BeatIndex,
  opening: readonly MatchFighter[],
  effects: BoardEffect[],
): { fighters: MatchFighter[]; effects: BoardEffect[]; step: BeatStepLog } {
  const snapshot = cloneFighters(fighters);
  let nextEffects = cloneEffects(effects);
  const results: ActionResult[] = [];

  for (const [playerId, plan] of Object.entries(plans)) {
    const action = beat === 1 ? plan.beat1 : plan.beat2;
    if (action.type !== "seed_heal") continue;
    const actor = snapshot.find((fighter) => fighter.playerId === playerId && isAlive(fighter));
    if (!actor) {
      results.push(failedResult(playerId, action, "Fighter is eliminated"));
      continue;
    }
    if ((actor.abilityCharges?.seed_heal ?? 0) <= 0) {
      results.push(failedResult(playerId, action, "No Seed Heal charges left", actor));
      continue;
    }
    const aim = adaptedAim(opening, actor, playerId, plan, beat, action.to);
    if (!isSeedHealCell(actor, aim)) {
      results.push(failedResult(playerId, action, "Seed Heal target is out of range", actor));
      continue;
    }
    if (occupantAtFighters(snapshot, aim)) {
      results.push(failedResult(playerId, action, "Cannot plant a seed on an occupied tile", actor));
      continue;
    }
    if (nextEffects.some((effect) => effect.x === aim.x && effect.y === aim.y)) {
      results.push(failedResult(playerId, action, "A seed is already planted there", actor));
      continue;
    }

    nextEffects = [
      ...nextEffects,
      {
        id: `seed-${playerId}-${beat}-${aim.x}-${aim.y}`,
        type: "seed_heal",
        x: aim.x,
        y: aim.y,
        ownerId: playerId,
      },
    ];
    results.push({
      playerId,
      action,
      success: true,
      reason: null,
      from: { x: actor.x, y: actor.y },
      to: aim,
      targetId: null,
      damage: 0,
      heal: 0,
    });
  }

  return {
    fighters: cloneFighters(fighters),
    effects: nextEffects,
    step: {
      beat,
      step: "enhancer",
      results,
      fighters: cloneFighters(fighters),
    },
  };
}

function resolveAttacks(
  fighters: MatchFighter[],
  plans: ResolutionLog["plans"],
  beat: BeatIndex,
  opening: readonly MatchFighter[],
): { fighters: MatchFighter[]; step: BeatStepLog } {
  const snapshot = cloneFighters(fighters);
  const damageByTarget = new Map<string, number>();
  const results: ActionResult[] = [];

  type HammerPush = {
    playerId: string;
    targetId: string;
    destination: BoardCell;
    resultIndex: number;
  };
  const hammerPushes: HammerPush[] = [];

  for (const [playerId, plan] of Object.entries(plans)) {
    const action = beat === 1 ? plan.beat1 : plan.beat2;
    if (
      action.type !== "attack" &&
      action.type !== "scythe_hit" &&
      action.type !== "hammer_swing"
    ) {
      continue;
    }
    const actor = snapshot.find((fighter) => fighter.playerId === playerId && isAlive(fighter));
    if (!actor) {
      results.push(failedResult(playerId, action, "Fighter is eliminated"));
      continue;
    }
    const chargeKey = action.type;
    if ((actor.abilityCharges?.[chargeKey] ?? 0) <= 0) {
      const label =
        action.type === "scythe_hit"
          ? "No Scythe Hit uses left this round"
          : action.type === "hammer_swing"
            ? "No Hammer Swing uses left this round"
            : "No Attack charges left";
      results.push(failedResult(playerId, action, label, actor));
      continue;
    }
    const aim = adaptedAim(opening, actor, playerId, plan, beat, action.to);
    const target = occupantAtFighters(snapshot, aim);
    if (!target) {
      results.push(failedResult(playerId, action, "No fighter on the targeted tile", actor));
      continue;
    }
    if (target.playerId === actor.playerId) {
      results.push(failedResult(playerId, action, "Cannot attack yourself", actor));
      continue;
    }
    if (
      (action.type === "attack" || action.type === "hammer_swing") &&
      !isOrthogonalAdjacent(actor, target)
    ) {
      results.push(
        failedResult(
          playerId,
          action,
          "Target is no longer orthogonally adjacent after earlier steps",
          actor,
        ),
      );
      continue;
    }
    if (action.type === "scythe_hit" && manhattanDistance(actor, target) > 2) {
      results.push(
        failedResult(playerId, action, "Scythe Hit target is out of range", actor),
      );
      continue;
    }

    damageByTarget.set(target.playerId, (damageByTarget.get(target.playerId) ?? 0) + 1);
    const resultIndex = results.length;
    let to: BoardCell = { x: target.x, y: target.y };
    if (action.type === "hammer_swing") {
      const destination = pushDestination(actor, target);
      if (destination && !occupantAtFighters(snapshot, destination)) {
        to = destination;
        hammerPushes.push({
          playerId,
          targetId: target.playerId,
          destination,
          resultIndex,
        });
      }
    }
    results.push({
      playerId,
      action,
      success: true,
      reason: null,
      from: { x: actor.x, y: actor.y },
      to,
      targetId: target.playerId,
      damage: 1,
      heal: 0,
    });
  }

  let next = cloneFighters(fighters);
  for (const [targetId, damage] of damageByTarget) {
    next = next.map((fighter) => {
      if (fighter.playerId !== targetId) return fighter;
      const hp = fighter.hp - damage;
      if (hp <= 0) return { ...fighter, hp: 0, x: -1, y: -1 };
      return { ...fighter, hp };
    });
  }

  const byTarget = new Map<string, HammerPush[]>();
  const byDest = new Map<string, HammerPush[]>();
  for (const intent of hammerPushes) {
    const targetList = byTarget.get(intent.targetId) ?? [];
    targetList.push(intent);
    byTarget.set(intent.targetId, targetList);
    const destKey = cellKey(intent.destination);
    const destList = byDest.get(destKey) ?? [];
    destList.push(intent);
    byDest.set(destKey, destList);
  }
  const cancelled = new Set<number>();
  for (const intents of byTarget.values()) {
    if (intents.length > 1) for (const intent of intents) cancelled.add(intent.resultIndex);
  }
  for (const intents of byDest.values()) {
    if (intents.length > 1) for (const intent of intents) cancelled.add(intent.resultIndex);
  }
  for (const intent of hammerPushes) {
    if (cancelled.has(intent.resultIndex)) {
      const result = results[intent.resultIndex];
      const origin = snapshot.find((fighter) => fighter.playerId === intent.targetId);
      if (result && origin) result.to = { x: origin.x, y: origin.y };
      continue;
    }
    const target = next.find((fighter) => fighter.playerId === intent.targetId);
    if (!target || !isAlive(target)) continue;
    if (occupantAtFighters(next, intent.destination)) continue;
    next = next.map((fighter) =>
      fighter.playerId === intent.targetId
        ? { ...fighter, x: intent.destination.x, y: intent.destination.y }
        : fighter,
    );
  }

  const cleaned = removeDead(next);
  return {
    fighters: cleaned,
    step: { beat, step: "damage", results, fighters: cloneFighters(cleaned) },
  };
}

function resolveSpecials(
  fighters: MatchFighter[],
  plans: ResolutionLog["plans"],
  beat: BeatIndex,
  opening: readonly MatchFighter[],
  effects: BoardEffect[],
): { fighters: MatchFighter[]; effects: BoardEffect[]; step: BeatStepLog } {
  const snapshot = cloneFighters(fighters);
  let nextEffects = cloneEffects(effects);
  const results: ActionResult[] = [];

  for (const [playerId, plan] of Object.entries(plans)) {
    const action = beat === 1 ? plan.beat1 : plan.beat2;
    if (action.type !== "hot_coal") continue;
    const actor = snapshot.find((fighter) => fighter.playerId === playerId && isAlive(fighter));
    if (!actor) {
      results.push(failedResult(playerId, action, "Fighter is eliminated"));
      continue;
    }
    if ((actor.abilityCharges?.hot_coal ?? 0) <= 0) {
      results.push(failedResult(playerId, action, "No Hot Coal uses left this round", actor));
      continue;
    }
    const aim = adaptedAim(opening, actor, playerId, plan, beat, action.to);
    if (manhattanDistance(actor, aim) > 2 || !isOnBoard(aim)) {
      results.push(failedResult(playerId, action, "Hot Coal target is out of range", actor));
      continue;
    }
    if (occupantAtFighters(snapshot, aim)) {
      results.push(failedResult(playerId, action, "Cannot drop coal on an occupied tile", actor));
      continue;
    }
    if (nextEffects.some((effect) => effect.x === aim.x && effect.y === aim.y)) {
      results.push(failedResult(playerId, action, "That tile already has an effect", actor));
      continue;
    }

    nextEffects = [
      ...nextEffects,
      {
        id: `coal-${playerId}-${beat}-${aim.x}-${aim.y}`,
        type: "hot_coal",
        x: aim.x,
        y: aim.y,
        ownerId: playerId,
        turnsRemaining: HOT_COAL_TURNS,
      },
    ];
    results.push({
      playerId,
      action,
      success: true,
      reason: null,
      from: { x: actor.x, y: actor.y },
      to: aim,
      targetId: null,
      damage: 0,
      heal: 0,
    });
  }

  return {
    fighters: cloneFighters(fighters),
    effects: nextEffects,
    step: {
      beat,
      step: "special",
      results,
      fighters: cloneFighters(fighters),
    },
  };
}

function tickHotCoals(
  fighters: MatchFighter[],
  effects: BoardEffect[],
): { fighters: MatchFighter[]; effects: BoardEffect[]; messages: string[] } {
  const messages: string[] = [];
  let next = cloneFighters(fighters);
  const remaining: BoardEffect[] = [];

  for (const effect of effects) {
    if (effect.type !== "hot_coal") {
      remaining.push(effect);
      continue;
    }
    const victim = next.find(
      (fighter) => isAlive(fighter) && fighter.x === effect.x && fighter.y === effect.y,
    );
    if (victim) {
      next = next.map((fighter) => {
        if (fighter.playerId !== victim.playerId) return fighter;
        const hp = fighter.hp - 1;
        if (hp <= 0) return { ...fighter, hp: 0, x: -1, y: -1 };
        return { ...fighter, hp };
      });
      messages.push(`${victim.displayName} is burned by hot coal (−1)`);
    }
    const turnsRemaining = effect.turnsRemaining - 1;
    if (turnsRemaining > 0) {
      remaining.push({ ...effect, turnsRemaining });
    }
  }

  return { fighters: removeDead(next), effects: remaining, messages };
}

function previewOwnAction(
  fighters: MatchFighter[],
  playerId: string,
  action: PlannedAction,
): MatchFighter[] {
  const actor = fighters.find((fighter) => fighter.playerId === playerId && isAlive(fighter));
  if (!actor) return fighters;

  // Optimistic for beat-2 planning: assume your beat-1 intent lands.
  if (action.type === "move") {
    if (!isOrthogonalAdjacent(actor, action.to)) return fighters;
    return fighters.map((fighter) =>
      fighter.playerId === playerId ? { ...fighter, x: action.to.x, y: action.to.y } : fighter,
    );
  }

  if (action.type === "push") {
    if (!isOrthogonalAdjacent(actor, action.to)) return fighters;
    const target = occupantAtFighters(fighters, action.to);
    if (!target || target.playerId === actor.playerId) return fighters;
    const destination = pushDestination(actor, target);
    if (!destination) return fighters;
    const crownDamage = isOnCrown(target) ? 1 : 0;
    return fighters.map((fighter) => {
      if (fighter.playerId !== target.playerId) return fighter;
      const hp = fighter.hp - crownDamage;
      if (hp <= 0) return { ...fighter, hp: 0, x: -1, y: -1 };
      return { ...fighter, x: destination.x, y: destination.y, hp };
    });
  }

  if (action.type === "attack" || action.type === "scythe_hit" || action.type === "hammer_swing") {
    const inRange =
      action.type === "scythe_hit"
        ? manhattanDistance(actor, action.to) <= 2 && isOnBoard(action.to)
        : isOrthogonalAdjacent(actor, action.to);
    if (!inRange) return fighters;
    const target = occupantAtFighters(fighters, action.to);
    if (!target || target.playerId === actor.playerId) return fighters;
    const destination =
      action.type === "hammer_swing" ? pushDestination(actor, target) : null;
    return fighters.map((fighter) => {
      if (fighter.playerId !== target.playerId) return fighter;
      const hp = fighter.hp - 1;
      if (hp <= 0) return { ...fighter, hp: 0, x: -1, y: -1 };
      if (destination) return { ...fighter, x: destination.x, y: destination.y, hp };
      return { ...fighter, hp };
    });
  }

  // seed_heal / hot_coal do not move the actor; board effects are not previewed on fighters.
  return fighters;
}

interface ArenaOutcome {
  winnerId: string | null;
  isDraw: boolean;
}

function arenaOutcome(fighters: readonly MatchFighter[]): ArenaOutcome | null {
  const living = fighters.filter(isAlive);
  if (living.length > 1) return null;
  if (living.length === 1) return { winnerId: living[0]!.playerId, isDraw: false };
  return { winnerId: null, isDraw: true };
}

function applyArenaOutcome(
  state: MatchState,
  outcome: ArenaOutcome,
  nowMs: number,
  names: Map<string, string>,
): MatchState {
  const arenaWins = { ...state.arenaWins };
  if (outcome.winnerId && !outcome.isDraw) {
    arenaWins[outcome.winnerId] = (arenaWins[outcome.winnerId] ?? 0) + 1;
  }
  const wins = outcome.winnerId ? (arenaWins[outcome.winnerId] ?? 0) : 0;
  const seriesOver = Boolean(outcome.winnerId && !outcome.isDraw && wins >= ARENA_WINS_REQUIRED);
  const winnerName = outcome.winnerId ? (names.get(outcome.winnerId) ?? "A fighter") : null;
  const message = outcome.isDraw
    ? "Draw — the arena resets"
    : seriesOver
      ? `${winnerName} wins Crossroads Arena`
      : `${winnerName} takes the arena · ${wins}/${ARENA_WINS_REQUIRED}`;

  const recorded: MatchState = {
    ...state,
    arenaWins,
    eventLog: [
      ...state.eventLog,
      { id: `arena-${state.arena}-result`, round: state.round, message },
    ],
  };

  if (seriesOver) {
    return {
      ...recorded,
      status: "finished",
      phase: "finished",
      winnerId: outcome.winnerId,
      isDraw: false,
      planningDeadlineAt: null,
      plans: {},
      crownClaimPlayerId: null,
      claimWinsAtRound: null,
    };
  }

  return beginNextArena({ ...recorded, winnerId: null, isDraw: false }, nowMs);
}

function beginNextArena(state: MatchState, nowMs: number): MatchState {
  const arena = state.arena + 1;
  const ordered = [...state.fighters].sort((left, right) => left.seat - right.seat);
  const shift = (arena - 1) % CORNER_SPAWNS.length;
  const fighters = refreshRoundCharges(
    ordered.map((fighter, index) => {
      const spawn = CORNER_SPAWNS[(index + shift) % CORNER_SPAWNS.length];
      if (!spawn) throw new MatchRulesError("Missing corner spawn");
      const characterId = fighter.characterId ?? "farmer";
      return {
        ...fighter,
        x: spawn.x,
        y: spawn.y,
        hp: STARTING_HP,
        characterId,
        // Match-long charges persist across arenas; only per-round caps refresh.
        abilityCharges: { ...(fighter.abilityCharges ?? emptyAbilityCharges(characterId)) },
      };
    }),
  );
  const plans: Record<string, PlayerPlan> = {};
  for (const fighter of fighters) plans[fighter.playerId] = emptyPlan();

  return sealBotPlans({
    ...state,
    status: "active",
    phase: "planning",
    fighters,
    arena,
    round: 1,
    planningDeadlineAt: new Date(nowMs + planningDurationMs(1)).toISOString(),
    plans,
    effects: [],
    crownClaimPlayerId: null,
    claimWinsAtRound: null,
    winnerId: null,
    isDraw: false,
    eventLog: [
      ...state.eventLog,
      { id: `arena-${arena}-open`, round: 1, message: `Arena ${arena} opens` },
    ],
  });
}

/** Planning opened with one or zero fighters left — award the arena without another fight. */
function awardStandingWithoutFight(state: MatchState, nowMs: number): MatchState {
  const outcome = arenaOutcome(state.fighters) ?? { winnerId: null, isDraw: true };
  const names = nameIndex(state.fighters);
  const log: ResolutionLog = {
    round: state.round,
    arena: state.arena,
    endedArena: true,
    arenaWinnerId: outcome.isDraw ? null : outcome.winnerId,
    openingFighters: cloneFighters(state.fighters),
    plans: {},
    steps: [],
  };
  return applyArenaOutcome(
    {
      ...state,
      lastResolution: log,
      eventLog: [
        ...state.eventLog,
        eventEntry(
          state,
          state.eventLog.length,
          outcome.isDraw ? "The arena is empty" : "Only one fighter remains",
        ),
      ],
    },
    outcome,
    nowMs,
    names,
  );
}

function clearClaimIfDead(
  fighters: readonly MatchFighter[],
  crownClaimPlayerId: string | null,
): string | null {
  if (!crownClaimPlayerId) return null;
  const claimant = fighters.find((fighter) => fighter.playerId === crownClaimPlayerId);
  if (!claimant || !isAlive(claimant)) return null;
  return crownClaimPlayerId;
}

function removeDead(fighters: MatchFighter[]): MatchFighter[] {
  return fighters.map((fighter) =>
    fighter.hp <= 0 ? { ...fighter, hp: 0, x: -1, y: -1 } : fighter,
  );
}

function assertPlanning(state: MatchState, playerId: string): void {
  if (state.status !== "active" || state.phase !== "planning") {
    throw new MatchRulesError("Planning is closed");
  }
  const fighter = state.fighters.find((candidate) => candidate.playerId === playerId);
  if (!fighter || !isAlive(fighter)) {
    throw new MatchRulesError("That fighter is not on the board");
  }
  if (fighter.botStyle) {
    throw new MatchRulesError("Bots choose their own plans");
  }
}

function assertPlanActionShape(action: PlannedAction): void {
  if (action.type === "pass") return;
  if (!isOnBoard(action.to)) {
    throw new MatchRulesError("Action target is off the board");
  }
}

/** Queued beats reserve charges; clearing a beat frees them until lock-in/resolve. */
function assertPlanCharges(fighter: MatchFighter, plan: PlayerPlan): void {
  const used: Partial<Record<AbilityId, number>> = {};
  for (const action of [plan.beat1, plan.beat2]) {
    if (!action || action.type === "pass") continue;
    const ability = action.type as AbilityId;
    if (!ABILITIES[ability]) continue;
    used[ability] = (used[ability] ?? 0) + 1;
    const available = fighter.abilityCharges?.[ability] ?? 0;
    if ((used[ability] ?? 0) > available) {
      throw new MatchRulesError(`No ${ABILITIES[ability].name} charges left`);
    }
  }
}

function failedResult(
  playerId: string,
  action: PlannedAction,
  reason: string,
  from?: BoardCell | null,
): ActionResult {
  return {
    playerId,
    action,
    success: false,
    reason,
    from: from ?? null,
    to: action.type === "pass" ? null : action.to,
    targetId: null,
    damage: 0,
    heal: 0,
  };
}

function eventEntry(state: MatchState, index: number, message: string): MatchEvent {
  return {
    id: `${state.round}-${index}`,
    round: state.round,
    message,
  };
}

function rosterLabel(fighter: MatchFighter): string {
  if (!fighter.botStyle) return fighter.displayName;
  return `${fighter.displayName} (${BOT_STYLE_LABELS[fighter.botStyle]})`;
}

function nameIndex(fighters: readonly MatchFighter[]): Map<string, string> {
  return new Map(fighters.map((fighter) => [fighter.playerId, fighter.displayName]));
}

function cellLabel(cell: BoardCell): string {
  return `(${cell.x},${cell.y})`;
}

function describePlannedAction(action: PlannedAction): string {
  if (action.type === "pass") return "pass";
  if (action.type === "move") return `move to ${cellLabel(action.to)}`;
  if (action.type === "push") return `push ${cellLabel(action.to)}`;
  if (action.type === "scythe_hit") return `scythe hit ${cellLabel(action.to)}`;
  if (action.type === "seed_heal") return `plant seed at ${cellLabel(action.to)}`;
  if (action.type === "hammer_swing") return `hammer swing ${cellLabel(action.to)}`;
  if (action.type === "hot_coal") return `drop coal at ${cellLabel(action.to)}`;
  return `attack ${cellLabel(action.to)}`;
}

function describeResolutionSteps(
  log: ResolutionLog,
  names: Map<string, string>,
): string[] {
  const lines: string[] = [];
  for (const step of log.steps) {
    const category = ABILITY_CATEGORY_LABELS[step.step];
    for (const result of step.results) {
      const who = names.get(result.playerId) ?? result.playerId;
      if (result.success) {
        if (result.action.type === "move" && result.to) {
          const heal = result.heal > 0 ? ` (+${result.heal} seed heal)` : "";
          lines.push(
            `Beat ${step.beat} ${category}: ${who} moves to ${cellLabel(result.to)}${heal}`,
          );
        } else if (result.action.type === "push" && result.to) {
          const target = result.targetId ? names.get(result.targetId) ?? "foe" : "foe";
          const dmg = result.damage > 0 ? ` (−${result.damage} Crown)` : "";
          lines.push(
            `Beat ${step.beat} ${category}: ${who} pushes ${target} to ${cellLabel(result.to)}${dmg}`,
          );
        } else if (
          result.action.type === "attack" ||
          result.action.type === "scythe_hit" ||
          result.action.type === "hammer_swing"
        ) {
          const target = result.targetId ? names.get(result.targetId) ?? "foe" : "foe";
          const verb =
            result.action.type === "scythe_hit"
              ? "scythes"
              : result.action.type === "hammer_swing"
                ? "hammer-swings"
                : "hits";
          const shove =
            result.action.type === "hammer_swing" && result.to
              ? ` and shoves them to ${cellLabel(result.to)}`
              : "";
          lines.push(
            `Beat ${step.beat} ${category}: ${who} ${verb} ${target} for ${result.damage}${shove}`,
          );
        } else if (result.action.type === "seed_heal" && result.to) {
          lines.push(
            `Beat ${step.beat} ${category}: ${who} plants a seed at ${cellLabel(result.to)}`,
          );
        } else if (result.action.type === "hot_coal" && result.to) {
          lines.push(
            `Beat ${step.beat} ${category}: ${who} drops hot coal at ${cellLabel(result.to)}`,
          );
        }
      } else {
        lines.push(
          `Beat ${step.beat} ${category}: ${who} fails to ${describePlannedAction(result.action)} — ${result.reason}`,
        );
      }
    }
  }
  return lines;
}


/**
 * A queued step is a direction: from the round's starting cell, or from where
 * this fighter's own earlier move would have left them. Pushes change where
 * they stand, including a push on an earlier beat or before this step. The
 * same direction is taken from the cell they actually occupy. If that tile is
 * off the board, the action fails instead of snapping back to the old square.
 */
function adaptedAim(
  opening: readonly MatchFighter[],
  actor: BoardCell,
  playerId: string,
  plan: { beat1: PlannedAction; beat2: PlannedAction },
  beat: BeatIndex,
  planned: BoardCell,
): BoardCell {
  const start = opening.find((fighter) => fighter.playerId === playerId);
  if (!start || !isOnBoard(start)) return planned;

  let aimedFrom = { x: start.x, y: start.y };
  if (beat === 2 && plan.beat1.type === "move" && isOrthogonalAdjacent(aimedFrom, plan.beat1.to)) {
    aimedFrom = { x: plan.beat1.to.x, y: plan.beat1.to.y };
  }

  const dx = planned.x - aimedFrom.x;
  const dy = planned.y - aimedFrom.y;
  if (dx === 0 && dy === 0) return planned;
  const shifted = { x: actor.x + dx, y: actor.y + dy };
  return isOnBoard(shifted) ? shifted : planned;
}

function pushDestination(actor: BoardCell, target: BoardCell): BoardCell | null {
  const destination = {
    x: target.x + (target.x - actor.x),
    y: target.y + (target.y - actor.y),
  };
  return isOnBoard(destination) ? destination : null;
}

function occupantAtFighters(fighters: readonly MatchFighter[], cell: BoardCell): MatchFighter | null {
  return (
    fighters.find(
      (fighter) => isAlive(fighter) && fighter.x === cell.x && fighter.y === cell.y,
    ) ?? null
  );
}

function cloneFighters(fighters: readonly MatchFighter[]): MatchFighter[] {
  return fighters.map((fighter) => ({
    ...fighter,
    abilityCharges: { ...(fighter.abilityCharges ?? emptyAbilityCharges()) },
  }));
}

function cloneEffects(effects: readonly BoardEffect[]): BoardEffect[] {
  return effects.map((effect) => ({ ...effect }));
}

function manhattanCells(origin: BoardCell, range: number): BoardCell[] {
  if (!isOnBoard(origin) || range < 1) return [];
  const cells: BoardCell[] = [];
  for (let y = 0; y < BOARD_HEIGHT; y += 1) {
    for (let x = 0; x < BOARD_WIDTH; x += 1) {
      const cell = { x, y };
      const distance = manhattanDistance(origin, cell);
      if (distance > 0 && distance <= range) cells.push(cell);
    }
  }
  return cells;
}

function seedHealCells(origin: BoardCell): BoardCell[] {
  return manhattanCells(origin, 2);
}

function isSeedHealCell(origin: BoardCell, cell: BoardCell): boolean {
  if (!isOnBoard(origin) || !isOnBoard(cell)) return false;
  if (origin.x === cell.x && origin.y === cell.y) return false;
  return manhattanDistance(origin, cell) <= 2;
}

function hasCharge(
  fighter: MatchFighter,
  ability: AbilityId,
  queuedOther: PlannedAction | null,
  queuedSame: PlannedAction | null,
): boolean {
  const charges = fighter.abilityCharges ?? emptyAbilityCharges();
  let remaining = charges[ability] ?? 0;
  const def = ABILITIES[ability];
  const consume = (action: PlannedAction | null): void => {
    if (!action || action.type !== ability) return;
    remaining -= 1;
  };
  consume(queuedOther);
  consume(queuedSame);
  if (def.perRoundUses != null) {
    return remaining > 0;
  }
  return remaining > 0;
}

function spendCharges(fighters: MatchFighter[], results: readonly ActionResult[]): MatchFighter[] {
  const spent = new Map<string, Partial<Record<AbilityId, number>>>();
  for (const result of results) {
    if (result.action.type === "pass") continue;
    const ability = result.action.type as AbilityId;
    if (!ABILITIES[ability]) continue;
    const byAbility = spent.get(result.playerId) ?? {};
    byAbility[ability] = (byAbility[ability] ?? 0) + 1;
    spent.set(result.playerId, byAbility);
  }
  if (spent.size === 0) return fighters;
  return fighters.map((fighter) => {
    const byAbility = spent.get(fighter.playerId);
    if (!byAbility) return fighter;
    const abilityCharges = { ...(fighter.abilityCharges ?? emptyAbilityCharges()) };
    for (const [ability, amount] of Object.entries(byAbility) as Array<[AbilityId, number]>) {
      abilityCharges[ability] = Math.max(0, (abilityCharges[ability] ?? 0) - amount);
    }
    return { ...fighter, abilityCharges };
  });
}

/** Refresh per-round limited abilities (Scythe Hit) at the start of a new planning round. */
function refreshRoundCharges(fighters: MatchFighter[]): MatchFighter[] {
  return fighters.map((fighter) => {
    const abilityCharges = { ...(fighter.abilityCharges ?? emptyAbilityCharges()) };
    for (const [id, def] of Object.entries(ABILITIES) as Array<[AbilityId, (typeof ABILITIES)[AbilityId]]>) {
      if (def.perRoundUses != null) {
        abilityCharges[id] = def.perRoundUses;
      }
    }
    return { ...fighter, abilityCharges };
  });
}

function cellKey(cell: BoardCell): string {
  return `${cell.x},${cell.y}`;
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
