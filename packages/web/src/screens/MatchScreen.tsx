import { listLegalActions, type Match, type MatchAction } from "@rune-wars/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, getMatch, submitMatchAction } from "../api.ts";
import { MatchBoard } from "../board/MatchBoard.tsx";
import { useMatchChannel } from "../match/useMatchChannel.ts";

type Intent = "move" | "push" | "attack" | null;

interface MatchScreenProps {
  code: string;
  playerId: string;
}

export function MatchScreen({ code, playerId }: MatchScreenProps) {
  const [match, setMatch] = useState<Match | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intent, setIntent] = useState<Intent>(null);
  const [pending, setPending] = useState(false);
  const versionRef = useRef(0);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    try {
      const next = await getMatch(code);
      if (requestId !== requestRef.current) return;
      if (next.version < versionRef.current) return;
      versionRef.current = next.version;
      setMatch(next);
      setError(null);
      if (next.state.activePlayerId !== playerId || next.state.status === "finished") {
        setIntent(null);
      }
    } catch (caught) {
      if (requestId !== requestRef.current) return;
      setError(caught instanceof Error ? caught.message : "Could not load the match");
    }
  }, [code, playerId]);

  useEffect(() => {
    void load();
  }, [load]);

  const live = useMatchChannel(code, (version) => {
    if (version > versionRef.current) void load();
  });

  async function runAction(action: MatchAction) {
    setPending(true);
    setError(null);
    try {
      const next = await submitMatchAction(code, playerId, action);
      if (next.version >= versionRef.current) {
        versionRef.current = next.version;
        setMatch(next);
      }
      setIntent(null);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
      } else {
        setError(caught instanceof Error ? caught.message : "Action failed");
      }
      void load();
    } finally {
      setPending(false);
    }
  }

  const legal = match ? listLegalActions(match.state, playerId) : [];
  const yourTurn = match?.state.activePlayerId === playerId && match.state.status === "active";
  const canMove = legal.some((action) => action.type === "move");
  const canPush = legal.some((action) => action.type === "push");
  const canAttack = legal.some((action) => action.type === "attack");
  const winner = match?.state.fighters.find((fighter) => fighter.playerId === match.state.winnerId);

  return (
    <main className="shell lobby-shell">
      <header className="lobby-bar">
        <div>
          <p className="kicker">Crossroads Arena · {liveLabel(live)}</p>
          <h1>
            <span data-testid="match-code">{code}</span>
          </h1>
        </div>
        <p className="hint" data-testid="match-version">
          Match v{match?.version ?? "…"}
        </p>
      </header>

      {error ? (
        <p className="alert" role="alert">
          {error}
        </p>
      ) : null}

      {match?.state.status === "finished" ? (
        <p className="banner" data-testid="match-winner">
          {winner ? `${winner.displayName} wins` : "Match over"}
        </p>
      ) : null}

      <div className="lobby-grid">
        {match ? (
          <MatchBoard
            match={match}
            playerId={playerId}
            intent={intent}
            onAction={(action) => {
              if (!pending) void runAction(action);
            }}
          />
        ) : (
          <div className="board status-board">Loading arena…</div>
        )}

        <aside className="seats">
          <div className="seats-heading">
            <h2>Fighters</h2>
            <p>{yourTurn ? `${match?.state.actionsRemaining ?? 0} left` : "Wait"}</p>
          </div>
          <ol data-testid="fighter-list">
            {(match?.state.fighters ?? []).map((fighter) => {
              const active = fighter.playerId === match?.state.activePlayerId;
              const claimed = fighter.playerId === match?.state.crownClaimPlayerId;
              const you = fighter.playerId === playerId;
              return (
                <li
                  key={fighter.playerId}
                  className={fighter.hp > 0 ? "filled" : "open"}
                  data-active={active ? "true" : "false"}
                >
                  <span>
                    {active ? "Active" : `Seat ${fighter.seat + 1}`}
                    {claimed ? " · Crown" : ""}
                  </span>
                  <strong>
                    {fighter.displayName}
                    {you ? " (you)" : ""} · {fighter.hp} HP
                  </strong>
                </li>
              );
            })}
          </ol>

          <div className="action-row">
            <button
              type="button"
              className={intent === "move" ? undefined : "secondary"}
              disabled={!yourTurn || !canMove || pending}
              onClick={() => setIntent("move")}
            >
              Move
            </button>
            <button
              type="button"
              className={intent === "push" ? undefined : "secondary"}
              disabled={!yourTurn || !canPush || pending}
              onClick={() => setIntent("push")}
            >
              Push
            </button>
            <button
              type="button"
              className={intent === "attack" ? undefined : "secondary"}
              disabled={!yourTurn || !canAttack || pending}
              onClick={() => setIntent("attack")}
            >
              Attack
            </button>
            <button
              type="button"
              className="ghost"
              data-testid="end-turn"
              disabled={!yourTurn || pending}
              onClick={() => void runAction({ type: "endTurn" })}
            >
              End turn
            </button>
          </div>
          <p className="hint">
            {yourTurn
              ? intent
                ? `Select a ${intent} target on the board`
                : "Choose an action, or end your turn early"
              : "Waiting for the active fighter"}
          </p>
        </aside>
      </div>
    </main>
  );
}

function liveLabel(status: "connecting" | "live" | "offline"): string {
  if (status === "live") return "Live";
  if (status === "offline") return "Offline";
  return "Connecting";
}
