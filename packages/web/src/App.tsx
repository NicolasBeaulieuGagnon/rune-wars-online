import type { LobbySession } from "@rune-wars/shared";
import { useEffect, useState } from "react";
import { getLobby } from "./api.ts";
import { ArenaPreviewScreen } from "./screens/ArenaPreviewScreen.tsx";
import { HomeScreen } from "./screens/HomeScreen.tsx";
import { LobbyScreen } from "./screens/LobbyScreen.tsx";
import { MatchScreen } from "./screens/MatchScreen.tsx";
import { clearSession, loadSession, saveSession } from "./session.ts";

type Route =
  | { name: "home" }
  | { name: "arena" }
  | { name: "lobby"; code: string; playerId: string }
  | { name: "match"; code: string; playerId: string };

function initialRoute(): Route {
  if (typeof window !== "undefined" && window.location.hash === "#arena") {
    return { name: "arena" };
  }
  return { name: "home" };
}

export function App() {
  const [route, setRoute] = useState<Route>(initialRoute);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (route.name === "arena") {
      window.location.hash = "arena";
    } else if (window.location.hash === "#arena") {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, [route.name]);

  useEffect(() => {
    const session = loadSession();
    if (!session) {
      setReady(true);
      return;
    }

    // Prefer an explicit arena preview over session restore.
    if (window.location.hash === "#arena") {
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
    return (
      <MatchScreen
        code={route.code}
        playerId={route.playerId}
        onReturnToLobby={() => {
          setRoute({ name: "lobby", code: route.code, playerId: route.playerId });
        }}
      />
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
        onMatchStarted={() => {
          setRoute({ name: "match", code: route.code, playerId: route.playerId });
        }}
      />
    );
  }

  if (route.name === "arena") {
    return (
      <div className="pixel-ui">
        <ArenaPreviewScreen onBack={() => setRoute({ name: "home" })} />
      </div>
    );
  }

  return (
    <HomeScreen onJoined={enterLobby} onPreviewArena={() => setRoute({ name: "arena" })} />
  );
}
