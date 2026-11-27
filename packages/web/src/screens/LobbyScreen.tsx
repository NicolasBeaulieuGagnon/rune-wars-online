import type { Lobby } from "@rune-wars/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, getLobby, leaveLobby, startMatch } from "../api.ts";
import { BoardPlaceholder } from "../board/BoardPlaceholder.tsx";
import { CardRow } from "../cards/CardRow.tsx";
import { useLobbyChannel } from "../lobby/useLobbyChannel.ts";

interface LobbyScreenProps {
  code: string;
  playerId: string;
  onLeave: () => void;
  onMatchStarted: () => void;
}

export function LobbyScreen({ code, playerId, onLeave, onMatchStarted }: LobbyScreenProps) {
  const [lobby, setLobby] = useState<Lobby | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const versionRef = useRef(0);
  const requestRef = useRef(0);
  const onLeaveRef = useRef(onLeave);
  const onMatchStartedRef = useRef(onMatchStarted);
  onLeaveRef.current = onLeave;
  onMatchStartedRef.current = onMatchStarted;

  const load = useCallback(async () => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    try {
      const next = await getLobby(code);
      if (requestId !== requestRef.current) return;
      if (!next.players.some((player) => player.id === playerId)) {
        onLeaveRef.current();
        return;
      }
      if (next.version < versionRef.current) return;
      versionRef.current = next.version;
      setLobby(next);
      setError(null);
      if (next.status === "in_match") {
        onMatchStartedRef.current();
      }
    } catch (caught) {
      if (requestId !== requestRef.current) return;
      if (caught instanceof ApiError && caught.status === 404) {
        onLeaveRef.current();
        return;
      }
      if (versionRef.current === 0) {
        setError(caught instanceof Error ? caught.message : "Could not load the lobby");
      }
    }
  }, [code, playerId]);

  useEffect(() => {
    void load();
  }, [load]);

  const live = useLobbyChannel(code, (version) => {
    if (version > versionRef.current) void load();
  });

  async function leaveTable() {
    setLeaving(true);
    setError(null);
    try {
      await leaveLobby(code, playerId);
      onLeave();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 404) {
        onLeave();
        return;
      }
      setError(caught instanceof Error ? caught.message : "Could not leave the table");
      setLeaving(false);
    }
  }

  async function beginMatch() {
    setStarting(true);
    setError(null);
    try {
      await startMatch(code, playerId);
      onMatchStarted();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not start the match");
      setStarting(false);
    }
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const seated = lobby?.players.length ?? 0;
  const maxPlayers = lobby?.maxPlayers ?? 4;
  const host = lobby?.players.find((player) => player.seat === 0);
  const isHost = host?.id === playerId;
  const canStart = isHost && seated >= 2 && lobby?.status === "waiting";

  return (
    <main className="shell lobby-shell">
      <header className="lobby-bar">
        <div>
          <p className="kicker">Waiting table · {liveLabel(live)}</p>
          <h1>
            <span data-testid="lobby-code">{code}</span>
          </h1>
        </div>
        <div className="bar-actions">
          <button type="button" className="secondary" onClick={() => void copyCode()}>
            {copied ? "Copied" : "Copy code"}
          </button>
          {isHost ? (
            <button
              type="button"
              data-testid="start-match"
              disabled={!canStart || starting}
              onClick={() => void beginMatch()}
            >
              {starting ? "Starting…" : "Start match"}
            </button>
          ) : null}
          <button type="button" className="ghost" data-testid="leave-lobby" disabled={leaving} onClick={() => void leaveTable()}>
            {leaving ? "Leaving…" : "Back to menu"}
          </button>
        </div>
      </header>

      {error ? (
        <p className="alert" role="alert">
          {error}
        </p>
      ) : null}

      <div className="lobby-grid">
        <BoardPlaceholder />
        <aside className="seats">
          <div className="seats-heading">
            <h2>Seats</h2>
            <p data-testid="seat-count">
              {seated} / {maxPlayers}
            </p>
          </div>
          <ol data-testid="player-list">
            {Array.from({ length: maxPlayers }, (_, seat) => {
              const player = lobby?.players.find((candidate) => candidate.seat === seat);
              const you = player?.id === playerId;
              return (
                <li key={seat} className={player ? "filled" : "open"} data-seat={seat}>
                  <span>{seat === 0 ? "Host" : `Seat ${seat + 1}`}</span>
                  <strong>
                    {player ? player.displayName : "Open"}
                    {you ? " (you)" : ""}
                  </strong>
                </li>
              );
            })}
          </ol>
          <p className="hint">
            {isHost
              ? seated < 2
                ? "Need at least two fighters to start Crossroads Arena"
                : "Start when the table is ready"
              : "Waiting for the host to start"}
          </p>
          <p className="hint">Version {lobby?.version ?? "…"}</p>
        </aside>
      </div>

      <CardRow />
    </main>
  );
}

function liveLabel(status: "connecting" | "live" | "offline"): string {
  if (status === "live") return "Live";
  if (status === "offline") return "Offline";
  return "Connecting";
}
