import { z } from "zod";
import {
  isDisplayName,
  isLobbyCode,
  normalizeDisplayName,
  normalizeLobbyCode,
} from "./rules/lobby-rules.ts";
import { ACTIONS_PER_TURN, STARTING_HP } from "./rules/match-rules.ts";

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
});

export const matchStateSchema = z.object({
  status: z.enum(["active", "finished"]),
  fighters: z.array(matchFighterSchema).min(2).max(4),
  turnOrder: z.array(z.string().min(1)).min(2).max(4),
  activePlayerId: z.string().min(1),
  actionsRemaining: z.number().int().min(0).max(ACTIONS_PER_TURN),
  crownClaimPlayerId: z.string().min(1).nullable(),
  winnerId: z.string().min(1).nullable(),
});

export const matchSchema = z.object({
  id: z.string().min(1),
  lobbyCode: lobbyCodeSchema,
  version: z.number().int().positive(),
  state: matchStateSchema,
});

export const matchUpdatedEventSchema = z.object({
  version: z.number().int().positive(),
});

export const matchActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("move"),
    to: boardCellSchema,
  }),
  z.object({
    type: z.literal("push"),
    targetId: z.string().min(1),
  }),
  z.object({
    type: z.literal("attack"),
    targetId: z.string().min(1),
  }),
  z.object({
    type: z.literal("endTurn"),
  }),
]);

export const submitMatchActionBodySchema = z.object({
  playerId: z.string().min(1),
  action: matchActionSchema,
});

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
export type MatchState = z.infer<typeof matchStateSchema>;
export type Match = z.infer<typeof matchSchema>;
export type MatchUpdatedEvent = z.infer<typeof matchUpdatedEventSchema>;
export type MatchAction = z.infer<typeof matchActionSchema>;
export type SubmitMatchActionBody = z.infer<typeof submitMatchActionBodySchema>;
