import {
  CHARACTER_IDS,
  CHARACTER_KITS,
  CHARACTER_LABELS,
  type CharacterId,
  type Lobby,
} from "@rune-wars/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, getLobby, leaveLobby, lockLobby, selectLobbyCharacter } from "../api.ts";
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
  const [locking, setLocking] = useState(false);
  const [selectingCharacter, setSelectingCharacter] = useState(false);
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

  async function selectCharacter(characterId: CharacterId) {
    if (youLocked || selectingCharacter) return;
    setSelectingCharacter(true);
    setError(null);
    try {
      const next = await selectLobbyCharacter(code, playerId, characterId);
      versionRef.current = Math.max(versionRef.current, next.version);
      setLobby(next);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not select character");
    } finally {
      setSelectingCharacter(false);
    }
  }

  async function lockIn() {
    setLocking(true);
    setError(null);
    try {
      const next = await lockLobby(code, playerId);
      versionRef.current = Math.max(versionRef.current, next.version);
      setLobby(next);
      if (next.status === "in_match") onMatchStarted();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not lock in");
    } finally {
      setLocking(false);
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

  const maxPlayers = lobby?.maxPlayers ?? 4;
  const you = lobby?.players.find((player) => player.id === playerId);
  const youLocked = Boolean(you?.lockedIn);
  const selectedCharacter: CharacterId = you?.characterId ?? "farmer";
  const selectedKit = CHARACTER_KITS[selectedCharacter];
  let openSeats = 0;

  return (
    <main className="lobby-stage pixel-ui">
      <div className="lobby-chamber" aria-hidden="true">
        <div className="lobby-sky" />
        <div className="lobby-arch lobby-arch-left" />
        <div className="lobby-arch lobby-arch-right" />
        <div className="lobby-shaft" />
        <div className="lobby-torch lobby-torch-left" />
        <div className="lobby-torch lobby-torch-right" />
        <div className="lobby-floor" />
      </div>

      <header className="arena-logo">
        <span>Crossroads</span>
        <strong>Arena</strong>
      </header>

      <button
        type="button"
        className="lobby-leave"
        data-testid="leave-lobby"
        disabled={leaving}
        onClick={() => void leaveTable()}
      >
        {leaving ? "Leaving…" : "Leave"}
      </button>

      <section className="pedestal" aria-label={CHARACTER_LABELS[selectedCharacter]}>
        <div
          className="pedestal-hero"
          style={{
            backgroundImage: `url(/characters/${selectedKit.assetFolder}/battle_idle_south.png)`,
          }}
        />
        <div className="pedestal-shadow" />
        <div className="pedestal-stone">
          <div className="pedestal-ring" />
        </div>
        <p className="pedestal-name">{CHARACTER_LABELS[selectedCharacter]}</p>
      </section>

      <aside className="lobby-panel" aria-label="Lobby">
        <h1>Lobby</h1>
        <p className="lobby-code-row">
          <span data-testid="lobby-code">{code}</span>
          <button type="button" onClick={() => void copyCode()}>
            {copied ? "Copied" : "Copy"}
          </button>
        </p>
        <p className="lobby-live">{liveLabel(live)}</p>
        <ol data-testid="player-list">
          {Array.from({ length: maxPlayers }, (_, seat) => {
            const player = lobby?.players.find((candidate) => candidate.seat === seat);
            if (!player) {
              const label = openSeats === 0 ? "Connecting..." : "Searching...";
              openSeats += 1;
              return (
                <li key={seat} className="is-open" data-seat={seat}>
                  <SeatIcon />
                  <strong>{label}</strong>
                </li>
              );
            }
            const isYou = player.id === playerId;
            return (
              <li key={seat} className="is-seated" data-seat={seat}>
                <SeatIcon />
                <strong>
                  {player.displayName}
                  {isYou ? " (you)" : ""}
                </strong>
                <span className={player.lockedIn ? "is-locked" : "is-choosing"}>
                  {player.lockedIn ? "Locked in" : "Choosing"}
                </span>
              </li>
            );
          })}
        </ol>
        {error ? (
          <p className="alert" role="alert">
            {error}
          </p>
        ) : null}
      </aside>

      <button
        type="button"
        className="lock-in"
        data-testid="lock-in"
        disabled={youLocked || locking || !you}
        onClick={() => void lockIn()}
      >
        {locking ? "Locking in…" : youLocked ? "Locked in" : "Lock in"}
      </button>

      <div className="roster" aria-label="Characters">
        {CHARACTER_IDS.map((characterId) => {
          const kit = CHARACTER_KITS[characterId];
          const selected = (you?.characterId ?? "farmer") === characterId;
          return (
            <button
              key={characterId}
              type="button"
              className={`roster-portrait${selected ? " is-selected" : ""}`}
              aria-pressed={selected}
              aria-label={CHARACTER_LABELS[characterId]}
              disabled={youLocked || selectingCharacter || !you}
              onClick={() => void selectCharacter(characterId)}
            >
              <img
                src={`/characters/${kit.assetFolder}/portrait.png`}
                alt={CHARACTER_LABELS[characterId]}
              />
              <span className="roster-portrait-name">{CHARACTER_LABELS[characterId]}</span>
            </button>
          );
        })}
      </div>
    </main>
  );
}

function SeatIcon() {
  return (
    <svg className="seat-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="8" r="3.2" />
      <path d="M6.5 19.2c.8-3.2 2.8-4.8 5.5-4.8s4.7 1.6 5.5 4.8" />
    </svg>
  );
}

function liveLabel(status: "connecting" | "live" | "offline"): string {
  if (status === "live") return "Live";
  if (status === "offline") return "Offline";
  return "Connecting";
}
