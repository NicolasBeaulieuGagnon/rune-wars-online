import { browserSessionSchema, type BrowserSession } from "@rune-wars/shared";

const STORAGE_KEY = "rune-wars.session";

export function saveSession(session: BrowserSession): void {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function loadSession(): BrowserSession | null {
  const raw = sessionStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    return browserSessionSchema.parse(JSON.parse(raw));
  } catch {
    sessionStorage.removeItem(STORAGE_KEY);
    return null;
  }
}

export function clearSession(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}
