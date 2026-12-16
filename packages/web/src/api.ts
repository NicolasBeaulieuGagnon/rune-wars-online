import {
  leaveLobbyResultSchema,
  lobbySchema,
  lobbySessionSchema,
  matchSchema,
  type CharacterId,
  type LeaveLobbyResult,
  type Lobby,
  type LobbySession,
  type Match,
  type PlannedAction,
} from "@rune-wars/shared";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function createLobby(displayName: string): Promise<LobbySession> {
  return request("/api/lobbies", lobbySessionSchema, {
    method: "POST",
    body: JSON.stringify({ displayName }),
  });
}

export function joinLobby(code: string, displayName: string): Promise<LobbySession> {
  return request("/api/lobbies/join", lobbySessionSchema, {
    method: "POST",
    body: JSON.stringify({ code, displayName }),
  });
}

export function getLobby(code: string): Promise<Lobby> {
  return request(`/api/lobbies/${encodeURIComponent(code)}`, lobbySchema);
}

export function lockLobby(code: string, playerId: string): Promise<Lobby> {
  return request(`/api/lobbies/${encodeURIComponent(code)}/lock`, lobbySchema, {
    method: "POST",
    body: JSON.stringify({ playerId }),
  });
}

export function selectLobbyCharacter(
  code: string,
  playerId: string,
  characterId: CharacterId,
): Promise<Lobby> {
  return request(`/api/lobbies/${encodeURIComponent(code)}/character`, lobbySchema, {
    method: "POST",
    body: JSON.stringify({ playerId, characterId }),
  });
}

export function leaveLobby(code: string, playerId: string): Promise<LeaveLobbyResult> {
  return request(`/api/lobbies/${encodeURIComponent(code)}/leave`, leaveLobbyResultSchema, {
    method: "POST",
    body: JSON.stringify({ playerId }),
  });
}

export function startMatch(code: string, playerId: string): Promise<Match> {
  return request(`/api/lobbies/${encodeURIComponent(code)}/start`, matchSchema, {
    method: "POST",
    body: JSON.stringify({ playerId }),
  });
}

export function getMatch(code: string, playerId: string): Promise<Match> {
  const query = new URLSearchParams({ playerId });
  return request(
    `/api/lobbies/${encodeURIComponent(code)}/match?${query.toString()}`,
    matchSchema,
  );
}

export function saveMatchPlan(
  code: string,
  playerId: string,
  patch: { beat1?: PlannedAction | null; beat2?: PlannedAction | null },
): Promise<Match> {
  return request(`/api/lobbies/${encodeURIComponent(code)}/match/plan`, matchSchema, {
    method: "PUT",
    body: JSON.stringify({ playerId, ...patch }),
  });
}

export function returnToLobby(code: string, playerId: string): Promise<Lobby> {
  return request(`/api/lobbies/${encodeURIComponent(code)}/return`, lobbySchema, {
    method: "POST",
    body: JSON.stringify({ playerId }),
  });
}

export function rematchMatch(code: string, playerId: string): Promise<Match> {
  return request(`/api/lobbies/${encodeURIComponent(code)}/rematch`, matchSchema, {
    method: "POST",
    body: JSON.stringify({ playerId }),
  });
}

export function lockMatchPlan(code: string, playerId: string): Promise<Match> {
  return request(`/api/lobbies/${encodeURIComponent(code)}/match/lock`, matchSchema, {
    method: "POST",
    body: JSON.stringify({ playerId }),
  });
}

async function request<T>(
  path: string,
  schema: { parse: (data: unknown) => T },
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      accept: "application/json",
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(readError(payload) ?? `Request failed (${response.status})`, response.status);
  }
  return schema.parse(payload);
}

function readError(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null || !("error" in payload)) return null;
  return typeof payload.error === "string" ? payload.error : null;
}
