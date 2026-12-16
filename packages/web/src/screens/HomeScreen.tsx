import type { LobbySession } from "@rune-wars/shared";
import { useState, type FormEvent } from "react";
import { createLobby, joinLobby } from "../api.ts";

interface HomeScreenProps {
  onJoined: (session: LobbySession) => void;
  onPreviewArena: () => void;
}

export function HomeScreen({ onJoined, onPreviewArena }: HomeScreenProps) {
  const [displayName, setDisplayName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"create" | "join" | null>(null);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    await run("create", () => createLobby(displayName));
  }

  async function handleJoin(event: FormEvent) {
    event.preventDefault();
    await run("join", () => joinLobby(code, displayName));
  }

  async function run(action: "create" | "join", task: () => Promise<LobbySession>) {
    setPending(action);
    setError(null);
    try {
      onJoined(await task());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not reach the table");
    } finally {
      setPending(null);
    }
  }

  return (
    <main className="shell">
      <section className="hero">
        <p className="kicker">Four seats, one table</p>
        <h1>Rune Wars Online</h1>
        <p className="lede">
          Create a lobby or join with a code. Lock in on the pedestal — the arena opens once everyone connected has locked in.
        </p>
      </section>

      <div className="panel">
        <label className="field">
          <span>Display name</span>
          <input
            data-testid="display-name"
            value={displayName}
            maxLength={20}
            autoComplete="nickname"
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </label>

        <form className="stack" onSubmit={(event) => void handleCreate(event)}>
          <button data-testid="create-lobby" type="submit" disabled={pending !== null}>
            {pending === "create" ? "Opening table…" : "Create lobby"}
          </button>
        </form>

        <form className="join" onSubmit={(event) => void handleJoin(event)}>
          <label className="field">
            <span>Lobby code</span>
            <input
              data-testid="join-code"
              value={code}
              maxLength={6}
              spellCheck={false}
              autoCapitalize="characters"
              onChange={(event) => setCode(event.target.value.toUpperCase())}
            />
          </label>
          <button data-testid="join-lobby" type="submit" className="secondary" disabled={pending !== null}>
            {pending === "join" ? "Joining…" : "Join"}
          </button>
        </form>

        {error ? (
          <p className="alert" role="alert">
            {error}
          </p>
        ) : null}

        <button
          type="button"
          className="secondary"
          data-testid="preview-arena"
          onClick={onPreviewArena}
          disabled={pending !== null}
        >
          Preview arena
        </button>
      </div>
    </main>
  );
}
