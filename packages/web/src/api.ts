import {
  leaveLobbyResultSchema,
  lobbySchema,
  lobbySessionSchema,
  matchSchema,
  type LeaveLobbyResult,
  type Lobby,
  type LobbySession,
  type Match,
  type MatchAction,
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

export function getMatch(code: string): Promise<Match> {
  return request(`/api/lobbies/${encodeURIComponent(code)}/match`, matchSchema);
}

export function submitMatchAction(
  code: string,
  playerId: string,
  action: MatchAction,
): Promise<Match> {
  return request(`/api/lobbies/${encodeURIComponent(code)}/match/actions`, matchSchema, {
    method: "POST",
    body: JSON.stringify({ playerId, action }),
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
