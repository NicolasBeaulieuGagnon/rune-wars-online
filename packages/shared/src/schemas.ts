import { z } from "zod";
import { BOT_STYLES } from "./rules/bots.ts";
import {
  isDisplayName,
  isLobbyCode,
  normalizeDisplayName,
  normalizeLobbyCode,
} from "./rules/lobby-rules.ts";
import { CHARACTER_IDS } from "./rules/kits.ts";
import { STARTING_HP } from "./rules/match-rules.ts";

export const characterIdSchema = z.enum(CHARACTER_IDS);

const abilityChargesSchema = z.object({
  push: z.number().int().nonnegative().default(20),
  move: z.number().int().nonnegative().default(20),
  attack: z.number().int().nonnegative().default(20),
  scythe_hit: z.number().int().nonnegative().default(2),
  seed_heal: z.number().int().nonnegative().default(2),
  hammer_swing: z.number().int().nonnegative().default(2),
  hot_coal: z.number().int().nonnegative().default(2),
});

const boardEffectSchema = z.discriminatedUnion("type", [
  z.object({
    id: z.string().min(1),
    type: z.literal("seed_heal"),
    x: z.number().int(),
    y: z.number().int(),
    ownerId: z.string().min(1),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("hot_coal"),
    x: z.number().int(),
    y: z.number().int(),
    ownerId: z.string().min(1),
    turnsRemaining: z.number().int().positive(),
  }),
]);

export const botStyleSchema = z.enum(BOT_STYLES);

export const displayNameSchema = z
  .string()
  .transform(normalizeDisplayName)
  .refine(isDisplayName, "Use 1–20 letters, numbers, or spaces");

export const lobbyCodeSchema = z
  .string()
  .transform(normalizeLobbyCode)
  .refine(isLobbyCode, "Enter a 6-character lobby code");

export const lobbyPlayerSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  seat: z.number().int().min(0).max(3),
  lockedIn: z.boolean(),
  characterId: characterIdSchema.default("farmer"),
  botStyle: botStyleSchema.nullable().optional(),
});

export const lobbyStatusSchema = z.enum(["waiting", "in_match"]);

export const lobbySchema = z.object({
  id: z.string().min(1),
  code: lobbyCodeSchema,
  version: z.number().int().positive(),
  status: lobbyStatusSchema,
  maxPlayers: z.number().int().min(1),
  players: z.array(lobbyPlayerSchema),
});

export const lobbySessionSchema = z.object({
  lobby: lobbySchema,
  player: lobbyPlayerSchema,
});

export const lobbyUpdatedEventSchema = z.object({
  version: z.number().int().positive(),
});

export const browserSessionSchema = z.object({
  code: lobbyCodeSchema,
  playerId: z.string().min(1),
  displayName: displayNameSchema,
});

export const createLobbyBodySchema = z.object({
  displayName: displayNameSchema,
});

export const joinLobbyBodySchema = z.object({
  code: lobbyCodeSchema,
  displayName: displayNameSchema,
});

export const leaveLobbyBodySchema = z.object({
  playerId: z.string().min(1),
});

export const leaveLobbyResultSchema = z.discriminatedUnion("closed", [
  z.object({
    closed: z.literal(true),
    lobby: z.null(),
  }),
  z.object({
    closed: z.literal(false),
    lobby: lobbySchema,
  }),
]);

export const codeParamsSchema = z.object({
  code: lobbyCodeSchema,
});

export const startMatchBodySchema = z.object({
  playerId: z.string().min(1),
});

export const boardCellSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
});

export const matchFighterSchema = z.object({
  playerId: z.string().min(1),
  displayName: z.string().min(1),
  seat: z.number().int().min(0).max(3),
  x: z.number().int(),
  y: z.number().int(),
  hp: z.number().int().min(0).max(STARTING_HP),
  characterId: characterIdSchema.default("farmer"),
  abilityCharges: abilityChargesSchema.default({
    push: 20,
    move: 20,
    attack: 20,
    scythe_hit: 2,
    seed_heal: 2,
    hammer_swing: 2,
    hot_coal: 2,
  }),
  botStyle: botStyleSchema.nullable().optional(),
});

export const plannedActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pass") }),
  z.object({ type: z.literal("move"), to: boardCellSchema }),
  z.object({ type: z.literal("push"), to: boardCellSchema }),
  z.object({ type: z.literal("attack"), to: boardCellSchema }),
  z.object({ type: z.literal("scythe_hit"), to: boardCellSchema }),
  z.object({ type: z.literal("seed_heal"), to: boardCellSchema }),
  z.object({ type: z.literal("hammer_swing"), to: boardCellSchema }),
  z.object({ type: z.literal("hot_coal"), to: boardCellSchema }),
]);

export const playerPlanSchema = z.object({
  beat1: plannedActionSchema.nullable(),
  beat2: plannedActionSchema.nullable(),
  locked: z.boolean(),
});

export const actionResultSchema = z.object({
  playerId: z.string().min(1),
  action: plannedActionSchema,
  success: z.boolean(),
  reason: z.string().nullable(),
  from: boardCellSchema.nullable(),
  to: boardCellSchema.nullable(),
  targetId: z.string().min(1).nullable(),
  damage: z.number().int().min(0),
  heal: z.number().int().min(0).default(0),
});

export const beatStepLogSchema = z.object({
  beat: z.union([z.literal(1), z.literal(2)]),
  step: z.enum(["disruption", "movement", "enhancer", "damage", "special"]),
  results: z.array(actionResultSchema),
  fighters: z.array(matchFighterSchema),
});

export const resolutionLogSchema = z.object({
  round: z.number().int().positive(),
  arena: z.number().int().positive().default(1),
  endedArena: z.boolean().default(false),
  arenaWinnerId: z.string().min(1).nullable().default(null),
  openingFighters: z.array(matchFighterSchema),
  plans: z.record(
    z.string(),
    z.object({
      beat1: plannedActionSchema,
      beat2: plannedActionSchema,
    }),
  ),
  steps: z.array(beatStepLogSchema),
});

export const matchEventSchema = z.object({
  id: z.string().min(1),
  round: z.number().int().positive(),
  message: z.string().min(1),
});

/** Full server/DB match state including sealed plans. */
export const matchStateSchema = z.object({
  status: z.enum(["active", "finished"]),
  phase: z.enum(["planning", "finished"]),
  fighters: z.array(matchFighterSchema).min(2).max(4),
  arena: z.number().int().positive().default(1),
  arenaWins: z.record(z.string(), z.number().int().nonnegative()).default({}),
  round: z.number().int().positive(),
  planningDeadlineAt: z.string().datetime().nullable(),
  plans: z.record(z.string(), playerPlanSchema),
  effects: z.array(boardEffectSchema).default([]),
  crownClaimPlayerId: z.string().min(1).nullable(),
  claimWinsAtRound: z.number().int().positive().nullable(),
  winnerId: z.string().min(1).nullable(),
  isDraw: z.boolean(),
  lastResolution: resolutionLogSchema.nullable(),
  eventLog: z.array(matchEventSchema),
});

/** Shared client payload — unrevealed orders stay out. */
export const matchClientStateSchema = z.object({
  status: z.enum(["active", "finished"]),
  phase: z.enum(["planning", "finished"]),
  fighters: z.array(matchFighterSchema).min(2).max(4),
  arena: z.number().int().positive().default(1),
  arenaWins: z.record(z.string(), z.number().int().nonnegative()).default({}),
  round: z.number().int().positive(),
  planningDeadlineAt: z.string().datetime().nullable(),
  readyPlayerIds: z.array(z.string().min(1)),
  yourPlan: playerPlanSchema.nullable(),
  effects: z.array(boardEffectSchema).default([]),
  crownClaimPlayerId: z.string().min(1).nullable(),
  claimWinsAtRound: z.number().int().positive().nullable(),
  winnerId: z.string().min(1).nullable(),
  isDraw: z.boolean(),
  lastResolution: resolutionLogSchema.nullable(),
  eventLog: z.array(matchEventSchema),
});

export const matchSchema = z.object({
  id: z.string().min(1),
  lobbyCode: lobbyCodeSchema,
  version: z.number().int().positive(),
  state: matchClientStateSchema,
});

export const matchUpdatedEventSchema = z.object({
  version: z.number().int().positive(),
});

export const getMatchQuerySchema = z.object({
  playerId: z.string().min(1),
});

export const savePlanBodySchema = z.object({
  playerId: z.string().min(1),
  beat1: plannedActionSchema.nullable().optional(),
  beat2: plannedActionSchema.nullable().optional(),
});

export const lockPlanBodySchema = z.object({
  playerId: z.string().min(1),
});

export const selectCharacterBodySchema = z.object({
  playerId: z.string().min(1),
  characterId: characterIdSchema,
});

/** @deprecated Sequential-turn actions; kept only so old callers fail Zod clearly if mixed. */
export const matchActionSchema = plannedActionSchema;

export const submitMatchActionBodySchema = savePlanBodySchema;

export type LobbyPlayer = z.infer<typeof lobbyPlayerSchema>;
export type Lobby = z.infer<typeof lobbySchema>;
export type LobbySession = z.infer<typeof lobbySessionSchema>;
export type LobbyUpdatedEvent = z.infer<typeof lobbyUpdatedEventSchema>;
export type BrowserSession = z.infer<typeof browserSessionSchema>;
export type CreateLobbyBody = z.infer<typeof createLobbyBodySchema>;
export type JoinLobbyBody = z.infer<typeof joinLobbyBodySchema>;
export type LeaveLobbyBody = z.infer<typeof leaveLobbyBodySchema>;
export type LeaveLobbyResult = z.infer<typeof leaveLobbyResultSchema>;
export type StartMatchBody = z.infer<typeof startMatchBodySchema>;
export type MatchFighter = z.infer<typeof matchFighterSchema>;
export type PlannedAction = z.infer<typeof plannedActionSchema>;
export type PlayerPlan = z.infer<typeof playerPlanSchema>;
export type ActionResult = z.infer<typeof actionResultSchema>;
export type BeatStepLog = z.infer<typeof beatStepLogSchema>;
export type ResolutionLog = z.infer<typeof resolutionLogSchema>;
export type MatchEvent = z.infer<typeof matchEventSchema>;
export type MatchState = z.infer<typeof matchStateSchema>;
export type MatchClientState = z.infer<typeof matchClientStateSchema>;
export type Match = z.infer<typeof matchSchema>;
export type MatchUpdatedEvent = z.infer<typeof matchUpdatedEventSchema>;
export type SavePlanBody = z.infer<typeof savePlanBodySchema>;
export type LockPlanBody = z.infer<typeof lockPlanBodySchema>;
export type SelectCharacterBody = z.infer<typeof selectCharacterBodySchema>;
export type MatchAction = PlannedAction;
export type SubmitMatchActionBody = SavePlanBody;
