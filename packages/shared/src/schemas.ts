import { z } from "zod";
import {
  isDisplayName,
  isLobbyCode,
  normalizeDisplayName,
  normalizeLobbyCode,
} from "./rules/lobby-rules.ts";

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

export const lobbySchema = z.object({
  id: z.string().min(1),
  code: lobbyCodeSchema,
  version: z.number().int().positive(),
  status: z.literal("waiting"),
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

export type LobbyPlayer = z.infer<typeof lobbyPlayerSchema>;
export type Lobby = z.infer<typeof lobbySchema>;
export type LobbySession = z.infer<typeof lobbySessionSchema>;
export type LobbyUpdatedEvent = z.infer<typeof lobbyUpdatedEventSchema>;
export type BrowserSession = z.infer<typeof browserSessionSchema>;
export type CreateLobbyBody = z.infer<typeof createLobbyBodySchema>;
export type JoinLobbyBody = z.infer<typeof joinLobbyBodySchema>;
export type LeaveLobbyBody = z.infer<typeof leaveLobbyBodySchema>;
export type LeaveLobbyResult = z.infer<typeof leaveLobbyResultSchema>;
