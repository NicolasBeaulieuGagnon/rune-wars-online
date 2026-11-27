import type { LobbySession } from "@rune-wars/shared";
import { useEffect, useState } from "react";
import { getLobby } from "./api.ts";
import { HomeScreen } from "./screens/HomeScreen.tsx";
import { LobbyScreen } from "./screens/LobbyScreen.tsx";
import { MatchScreen } from "./screens/MatchScreen.tsx";
import { clearSession, loadSession, saveSession } from "./session.ts";

type Route =
  | { name: "home" }
  | { name: "lobby"; code: string; playerId: string }
  | { name: "match"; code: string; playerId: string };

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
        if (lobby.status === "in_match") {
          setRoute({ name: "match", code: session.code, playerId: session.playerId });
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
    if (session.lobby.status === "in_match") {
      setRoute({ name: "match", code: session.lobby.code, playerId: session.player.id });
      return;
    }
    setRoute({ name: "lobby", code: session.lobby.code, playerId: session.player.id });
  }

  if (!ready) {
    return (
      <main className="shell">
        <p className="status">Restoring your seat…</p>
      </main>
    );
  }

  if (route.name === "match") {
    return <MatchScreen code={route.code} playerId={route.playerId} />;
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
        onMatchStarted={() => {
          setRoute({ name: "match", code: route.code, playerId: route.playerId });
        }}
      />
    );
  }

  return <HomeScreen onJoined={enterLobby} />;
}
