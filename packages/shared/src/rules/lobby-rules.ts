export const MAX_PLAYERS = 4;
export const LOBBY_CODE_LENGTH = 6;
export const LOBBY_UPDATED_EVENT = "lobby.updated";

const LOBBY_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LOBBY_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;
const DISPLAY_NAME_PATTERN = /^[A-Za-z0-9 ]+$/;

export function normalizeDisplayName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function isDisplayName(value: string): boolean {
  return value.length >= 1 && value.length <= 20 && DISPLAY_NAME_PATTERN.test(value);
}

export function normalizeLobbyCode(value: string): string {
  return value.trim().toUpperCase();
}

export function isLobbyCode(value: string): boolean {
  return LOBBY_CODE_PATTERN.test(value);
}

export function lobbyChannel(code: string): string {
  return `lobby:${code}`;
}

/** `nextInt` returns an integer in `[0, upperBound)`. */
export function generateLobbyCode(nextInt: (upperBound: number) => number): string {
  let code = "";
  for (let index = 0; index < LOBBY_CODE_LENGTH; index += 1) {
    const alphabetIndex = nextInt(LOBBY_CODE_ALPHABET.length);
    const character = LOBBY_CODE_ALPHABET[alphabetIndex];
    if (character === undefined) {
      throw new Error("Lobby code generator received an index outside the alphabet");
    }
    code += character;
  }
  return code;
}

export function canJoinLobby(playerCount: number, maxPlayers: number): boolean {
  return playerCount < maxPlayers;
}

export function closesLobby(playerCount: number): boolean {
  return playerCount <= 1;
}

export function allPlayersLocked(players: readonly { lockedIn: boolean }[]): boolean {
  return players.length > 0 && players.every((player) => player.lockedIn);
}

export function nextOpenSeat(takenSeats: readonly number[], maxPlayers = MAX_PLAYERS): number | null {
  for (let seat = 0; seat < maxPlayers; seat += 1) {
    if (!takenSeats.includes(seat)) return seat;
  }
  return null;
}
