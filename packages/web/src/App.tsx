import type { LobbySession } from "@rune-wars/shared";
import { useEffect, useState } from "react";
import { getLobby } from "./api.ts";
import { HomeScreen } from "./screens/HomeScreen.tsx";
import { LobbyScreen } from "./screens/LobbyScreen.tsx";
import { clearSession, loadSession, saveSession } from "./session.ts";

type Route = { name: "home" } | { name: "lobby"; code: string; playerId: string };

export function App() {
  const [route, setRoute] = useState<Route>({ name: "home" });
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const session = loadSession();
    if (!session) {
      setReady(true);
      return;
    }

    let cancelled = false;
    getLobby(session.code)
      .then((lobby) => {
        if (cancelled) return;
        const stillSeated = lobby.players.some((player) => player.id === session.playerId);
        if (!stillSeated) {
          clearSession();
          return;
        }
        setRoute({ name: "lobby", code: session.code, playerId: session.playerId });
      })
      .catch(() => {
        if (!cancelled) clearSession();
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  function enterLobby(session: LobbySession) {
    saveSession({
      code: session.lobby.code,
      playerId: session.player.id,
      displayName: session.player.displayName,
    });
    setRoute({ name: "lobby", code: session.lobby.code, playerId: session.player.id });
  }

  if (!ready) {
    return (
      <main className="shell">
        <p className="status">Restoring your seat…</p>
      </main>
    );
  }

  if (route.name === "lobby") {
    return (
      <LobbyScreen
        code={route.code}
        playerId={route.playerId}
        onLeave={() => {
          clearSession();
          setRoute({ name: "home" });
        }}
      />
    );
  }

  return <HomeScreen onJoined={enterLobby} />;
}
