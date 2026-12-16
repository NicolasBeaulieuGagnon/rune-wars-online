import {
  ABILITY_CATEGORIES,
  ARENA_WINS_REQUIRED,
  BOT_ROSTER,
  BOT_STYLE_LABELS,
  listLegalPlanActions,
  type AbilityCategory,
  type BeatIndex,
  type Match,
  type PlannedAction,
  type ResolutionLog,
} from "@rune-wars/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, getLobby, getMatch, lockMatchPlan, rematchMatch, returnToLobby, saveMatchPlan } from "../api.ts";
import { AbilityBar, abilitySlotsFor } from "../board/AbilityBar.tsx";
import { BeatTimeline } from "../board/BeatTimeline.tsx";
import { MatchBoard, type AbilityIntent } from "../board/MatchBoard.tsx";
import { useLobbyChannel } from "../lobby/useLobbyChannel.ts";
import { useMatchChannel } from "../match/useMatchChannel.ts";

type Intent = AbilityIntent | "pass";

interface MatchScreenProps {
  code: string;
  playerId: string;
  onReturnToLobby: () => void;
}

/** Empty phases (no actions) still linger briefly so the timeline is readable. */
const PHASE_EMPTY_MS = 100;
const BEAT_GAP_MS = 200;
/** Safety cap if a board animation never signals done. */
const PHASE_SAFETY_MS = 8000;
/** Hold the win banner, then uncover the next arena while the veil fades. */
const SHOWCASE_REVEAL_MS = 1440;
const SHOWCASE_TOTAL_MS = 2000;

export function MatchScreen({ code, playerId, onReturnToLobby }: MatchScreenProps) {
  const [match, setMatch] = useState<Match | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intent, setIntent] = useState<Intent>(null);
  const [editingBeat, setEditingBeat] = useState<BeatIndex>(1);
  const [pending, setPending] = useState(false);
  const [tableAction, setTableAction] = useState<"rematch" | "lobby" | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [playback, setPlayback] = useState<ResolutionPlayback | null>(null);
  const [showcase, setShowcase] = useState<ResolutionLog | null>(null);
  const [showcaseRevealed, setShowcaseRevealed] = useState(false);
  const versionRef = useRef(0);
  const requestRef = useRef(0);
  const roundRef = useRef<number | null>(null);
  const seenResolutionRef = useRef<string | null>(null);
  const hasMatchRef = useRef(false);
  const matchRef = useRef<Match | null>(null);
  const onReturnToLobbyRef = useRef(onReturnToLobby);
  onReturnToLobbyRef.current = onReturnToLobby;
  const eventLogRef = useRef<HTMLOListElement | null>(null);
  const planningRef = useRef(false);
  const pendingRef = useRef(false);
  const savePassRef = useRef<() => void>(() => {});

  const takeMatch = useCallback((next: Match) => {
    const previous = matchRef.current;
    const freshTable = Boolean(previous && previous.id !== next.id);
    if (freshTable) {
      versionRef.current = 0;
      seenResolutionRef.current = null;
      roundRef.current = null;
      hasMatchRef.current = false;
      setPlayback(null);
      setShowcase(null);
      setEditingBeat(1);
      setIntent(null);
    }
    if (!freshTable && next.version < versionRef.current) return;
    versionRef.current = next.version;
    if (!freshTable && roundRef.current !== null && roundRef.current !== next.state.round) {
      setEditingBeat(1);
      setIntent(null);
    }
    roundRef.current = next.state.round;
    const hadMatch = hasMatchRef.current;
    hasMatchRef.current = true;
    matchRef.current = next;
    setMatch(next);
    setError(null);
    if (next.state.yourPlan?.locked || next.state.status === "finished") {
      setIntent(null);
    }
    maybeStartPlayback(next, seenResolutionRef, setPlayback, setShowcase, hadMatch);
  }, []);

  const load = useCallback(async () => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    try {
      const next = await getMatch(code, playerId);
      if (requestId !== requestRef.current) return;
      takeMatch(next);
    } catch (caught) {
      if (requestId !== requestRef.current) return;
      setError(caught instanceof Error ? caught.message : "Could not load the match");
    }
  }, [code, playerId, takeMatch]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (match?.state.status !== "active" || match.state.phase !== "planning") return;
    const deadline = match.state.planningDeadlineAt;
    if (!deadline) return;
    const delay = Date.parse(deadline) - Date.now();
    const id = window.setTimeout(() => {
      void load();
    }, Math.max(delay, 0) + 300);
    return () => window.clearTimeout(id);
  }, [load, match?.state.phase, match?.state.planningDeadlineAt, match?.state.status]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const node = eventLogRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [match?.state.eventLog.length]);

  const playbackRef = useRef(playback);
  playbackRef.current = playback;

  const advancePlayback = useCallback(() => {
    setPlayback((currentPlayback) => {
      if (!currentPlayback) return null;
      return { ...currentPlayback, stepIndex: currentPlayback.stepIndex + 1 };
    });
  }, []);

  const onPlaybackStepDone = useCallback(() => {
    const currentPlayback = playbackRef.current;
    if (!currentPlayback) return;
    const current = currentPlayback.log.steps[currentPlayback.stepIndex];
    const next = currentPlayback.log.steps[currentPlayback.stepIndex + 1];
    const gap = current && next && current.beat !== next.beat ? BEAT_GAP_MS : 0;
    if (gap > 0) {
      window.setTimeout(advancePlayback, gap);
      return;
    }
    advancePlayback();
  }, [advancePlayback]);

  useEffect(() => {
    if (!playback) return;
    if (playback.stepIndex >= playback.log.steps.length) {
      const log = playback.log;
      const timeout = window.setTimeout(() => {
        setPlayback(null);
        if (log.endedArena && matchRef.current?.state.status !== "finished") {
          setShowcaseRevealed(false);
          setShowcase(log);
        }
      }, BEAT_GAP_MS);
      return () => window.clearTimeout(timeout);
    }

    const current = playback.log.steps[playback.stepIndex];
    const prev = playback.stepIndex > 0 ? playback.log.steps[playback.stepIndex - 1] : null;
    const beatGap = prev && current && prev.beat !== current.beat ? BEAT_GAP_MS : 0;
    const actionCount = current?.results.length ?? 0;
    const stepAtStart = playback.stepIndex;

    // Empty phases: fixed dwell. Action phases: board drives completion after anims.
    if (actionCount === 0) {
      const timeout = window.setTimeout(advancePlayback, PHASE_EMPTY_MS + beatGap);
      return () => window.clearTimeout(timeout);
    }

    const safety = window.setTimeout(() => {
      setPlayback((currentPlayback) => {
        if (!currentPlayback || currentPlayback.stepIndex !== stepAtStart) return currentPlayback;
        return { ...currentPlayback, stepIndex: currentPlayback.stepIndex + 1 };
      });
    }, PHASE_SAFETY_MS);
    return () => window.clearTimeout(safety);
  }, [playback, advancePlayback]);

  useEffect(() => {
    if (!showcase) return;
    const reveal = window.setTimeout(() => setShowcaseRevealed(true), SHOWCASE_REVEAL_MS);
    const done = window.setTimeout(() => setShowcase(null), SHOWCASE_TOTAL_MS);
    return () => {
      window.clearTimeout(reveal);
      window.clearTimeout(done);
    };
  }, [showcase]);

  const live = useMatchChannel(code, (version) => {
    if (version > versionRef.current) void load();
  });

  const lobbyVersionRef = useRef(0);
  useLobbyChannel(code, (version) => {
    if (version <= lobbyVersionRef.current) return;
    lobbyVersionRef.current = version;
    void (async () => {
      try {
        const lobby = await getLobby(code);
        lobbyVersionRef.current = Math.max(lobbyVersionRef.current, lobby.version);
        if (!lobby.players.some((player) => player.id === playerId)) {
          onReturnToLobbyRef.current();
          return;
        }
        if (lobby.status === "waiting") {
          onReturnToLobbyRef.current();
          return;
        }
        const next = await getMatch(code, playerId);
        takeMatch(next);
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 404) onReturnToLobbyRef.current();
      }
    })();
  });

  function applyMatch(next: Match) {
    takeMatch(next);
  }

  async function saveSlot(action: PlannedAction) {
    setPending(true);
    setError(null);
    try {
      const patch = editingBeat === 1 ? { beat1: action } : { beat2: action };
      const next = await saveMatchPlan(code, playerId, patch);
      await applyMatch(next);
      setIntent(null);
      if (editingBeat === 1 && !next.state.yourPlan?.locked) {
        setEditingBeat(2);
      }
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
      } else {
        setError(caught instanceof Error ? caught.message : "Could not save plan");
      }
      void load();
    } finally {
      setPending(false);
    }
  }

  async function clearSlot() {
    setPending(true);
    setError(null);
    try {
      const patch = editingBeat === 1 ? { beat1: null } : { beat2: null };
      const next = await saveMatchPlan(code, playerId, patch);
      await applyMatch(next);
      setIntent(null);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
      } else {
        setError(caught instanceof Error ? caught.message : "Could not clear slot");
      }
      void load();
    } finally {
      setPending(false);
    }
  }

  async function lockIn() {
    setPending(true);
    setError(null);
    try {
      const next = await lockMatchPlan(code, playerId);
      await applyMatch(next);
      setIntent(null);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
      } else {
        setError(caught instanceof Error ? caught.message : "Could not lock in");
      }
      void load();
    } finally {
      setPending(false);
    }
  }

  matchRef.current = match;

  async function rematch() {
    setTableAction("rematch");
    setError(null);
    try {
      takeMatch(await rematchMatch(code, playerId));
    } catch (caught) {
      if (caught instanceof ApiError && (caught.status === 404 || caught.status === 409)) {
        try {
          takeMatch(await getMatch(code, playerId));
          return;
        } catch (followup) {
          if (followup instanceof ApiError && followup.status === 404) {
            onReturnToLobby();
            return;
          }
        }
      }
      setError(caught instanceof Error ? caught.message : "Could not start a rematch");
    } finally {
      setTableAction(null);
    }
  }

  async function backToLobby() {
    setTableAction("lobby");
    setError(null);
    try {
      await returnToLobby(code, playerId);
      onReturnToLobby();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) {
        try {
          takeMatch(await getMatch(code, playerId));
          return;
        } catch {
          // The table may already have closed.
        }
      }
      if (caught instanceof ApiError && caught.status === 404) {
        onReturnToLobby();
        return;
      }
      setError(caught instanceof Error ? caught.message : "Could not return to the lobby");
      setTableAction(null);
    }
  }

  const plan = match?.state.yourPlan ?? null;
  const planning =
    match?.state.status === "active" &&
    match.state.phase === "planning" &&
    !plan?.locked &&
    !showcase;
  planningRef.current = planning;
  pendingRef.current = pending;
  savePassRef.current = () => {
    if (!planningRef.current || pendingRef.current) return;
    void saveSlot({ type: "pass" });
  };

  const legal = match ? listLegalPlanActions(match.state, playerId, editingBeat, plan) : [];
  const available = {
    move: legal.some((action) => action.type === "move"),
    push: legal.some((action) => action.type === "push"),
    attack: legal.some((action) => action.type === "attack"),
    scythe_hit: legal.some((action) => action.type === "scythe_hit"),
    seed_heal: legal.some((action) => action.type === "seed_heal"),
    hammer_swing: legal.some((action) => action.type === "hammer_swing"),
    hot_coal: legal.some((action) => action.type === "hot_coal"),
  } as const;
  const you = match?.state.fighters.find((fighter) => fighter.playerId === playerId) ?? null;
  const winner = match?.state.fighters.find((fighter) => fighter.playerId === match.state.winnerId);
  const remainingMs = match?.state.planningDeadlineAt
    ? Math.max(0, Date.parse(match.state.planningDeadlineAt) - nowMs)
    : 0;

  const boardPlayback =
    showcase && !showcaseRevealed
      ? { log: showcase, stepIndex: showcase.steps.length }
      : playback;

  const timeline = useMemo(
    () => deriveTimeline(boardPlayback, intent === "pass" ? null : intent),
    [boardPlayback, intent],
  );

  const showcaseWinner = showcase?.arenaWinnerId
    ? (showcase.openingFighters.find((fighter) => fighter.playerId === showcase.arenaWinnerId) ??
      null)
    : null;
  const showcaseLabel = !showcase
    ? null
    : showcase.arenaWinnerId
      ? `${showcaseWinner?.displayName ?? "A fighter"} won`
      : "Draw";
  const victory = match?.state.status === "finished" && !playback && !showcase;
  const victoryName = winner?.displayName ?? "A fighter";

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (!planningRef.current || pendingRef.current) return;

      if (event.key === "`" || event.key === "~") {
        event.preventDefault();
        savePassRef.current();
        return;
      }

      const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
      const self = matchRef.current?.state.fighters.find((fighter) => fighter.playerId === playerId);
      const slot = abilitySlotsFor(self?.characterId ?? "farmer").find((entry) => entry.hotkey === key);
      if (!slot || slot.intent === "locked") return;
      event.preventDefault();
      setIntent(slot.intent);
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [playerId]);

  return (
    <main className="match-arena pixel-ui">
      <header className="match-chrome">
        <details className="match-menu">
          <summary>Match</summary>
          <div className="match-menu-panel">
            <p className="match-menu-kicker">Crossroads Arena · {liveLabel(live)}</p>
            <p className="match-menu-code">
              Code <strong data-testid="match-code">{code}</strong>
            </p>
            <p className="hint" data-testid="match-version">
              Match v{match?.version ?? "…"} · Arena {match?.state.arena ?? "…"} · Round{" "}
              {match?.state.round ?? "…"}
            </p>
            <section className="match-menu-log" aria-label="Game event log">
              <h2>Event log</h2>
              <ol ref={eventLogRef} className="event-log" data-testid="event-log">
                {(match?.state.eventLog ?? []).length === 0 ? (
                  <li className="event-empty">Waiting for the first resolution…</li>
                ) : (
                  (match?.state.eventLog ?? []).map((entry) => (
                    <li key={entry.id}>
                      <span className="event-round">R{entry.round}</span>
                      <span>{entry.message}</span>
                    </li>
                  ))
                )}
              </ol>
            </section>
          </div>
        </details>

        <p className="match-chrome-status">
          Arena {match?.state.arena ?? "…"} · Round {match?.state.round ?? "…"} · first to{" "}
          {ARENA_WINS_REQUIRED} · {match?.state.readyPlayerIds.length ?? 0} ready
          {match?.state.crownClaimPlayerId
            ? ` · Crown: ${
                match.state.fighters.find((f) => f.playerId === match.state.crownClaimPlayerId)
                  ?.displayName ?? "claimed"
              }`
            : " · Crown: open"}
        </p>

        <ol data-testid="fighter-list" className="match-chrome-fighters" aria-label="Fighters">
          {(match?.state.fighters ?? []).map((fighter) => {
            const ready = match?.state.readyPlayerIds.includes(fighter.playerId);
            const claimed = fighter.playerId === match?.state.crownClaimPlayerId;
            const isYou = fighter.playerId === playerId;
            const blurb = fighter.botStyle
              ? BOT_ROSTER.find((bot) => bot.style === fighter.botStyle)?.blurb
              : undefined;
            return (
              <li
                key={fighter.playerId}
                className={fighter.hp > 0 ? "filled" : "open"}
                title={blurb}
              >
                <strong>
                  {fighter.displayName}
                  {isYou ? " (you)" : ""}
                </strong>
                <span>
                  {fighter.botStyle ? `${BOT_STYLE_LABELS[fighter.botStyle]} · ` : ""}
                  {ready ? "Ready" : fighter.hp > 0 ? "Planning" : "Down"}
                  {claimed ? " · Crown" : ""}
                </span>
                <span
                  className="win-pips"
                  data-testid={`wins-${fighter.playerId}`}
                  aria-label={`${match?.state.arenaWins[fighter.playerId] ?? 0} of ${ARENA_WINS_REQUIRED} arena wins`}
                >
                  {Array.from({ length: ARENA_WINS_REQUIRED }, (_, index) => (
                    <i
                      key={index}
                      className={
                        index < (match?.state.arenaWins[fighter.playerId] ?? 0) ? "is-full" : ""
                      }
                    />
                  ))}
                </span>
              </li>
            );
          })}
        </ol>
      </header>

      {error ? (
        <p className="alert match-alert" role="alert">
          {error}
        </p>
      ) : null}

      {victory ? (
        <div className="victory-screen" data-testid="match-winner" role="dialog" aria-label="Match result">
          <div className="victory-card">
            <p className="victory-kicker">Crossroads Arena</p>
            <h2 className="victory-title">
              {match?.state.isDraw ? "Draw" : `${victoryName} wins`}
            </h2>
            <p className="victory-detail">
              {match?.state.isDraw ? "Every fighter fell" : `First to ${ARENA_WINS_REQUIRED}`}
            </p>
            <div className="victory-actions">
              <button
                type="button"
                className="victory-rematch"
                disabled={tableAction !== null}
                onClick={() => void rematch()}
              >
                {tableAction === "rematch" ? "Starting…" : "Rematch"}
              </button>
              <button
                type="button"
                className="victory-lobby"
                disabled={tableAction !== null}
                onClick={() => void backToLobby()}
              >
                {tableAction === "lobby" ? "Leaving…" : "Return to Lobby"}
              </button>
            </div>
          </div>
          {!match?.state.isDraw ? <div className="victory-hero" aria-hidden="true" /> : null}
        </div>
      ) : null}

      <div className="match-playfield">
        <BeatTimeline
          editingBeat={editingBeat}
          resolving={Boolean(playback)}
          resolvingBeat={timeline.beat}
          activeCategory={timeline.active}
          completedCategories={timeline.completed}
        />

        <div className="arena-column">
          {match ? (
            <MatchBoard
              match={match}
              playerId={playerId}
              intent={intent === "pass" ? null : intent}
              editingBeat={editingBeat}
              playback={boardPlayback}
              onPlaybackStepDone={onPlaybackStepDone}
              onAction={(action) => {
                if (!pending && planning) void saveSlot(action);
              }}
            />
          ) : (
            <div className="board status-board">Loading arena…</div>
          )}
        </div>

        {showcase && showcaseLabel ? (
          <div className="arena-showcase" data-testid="arena-showcase" aria-live="polite">
            <p className="showcase-banner">{showcaseLabel}</p>
            {showcaseWinner ? <div className="showcase-hero" aria-hidden="true" /> : null}
          </div>
        ) : null}
      </div>

      <AbilityBar
        you={you}
        intent={intent === "pass" ? null : intent}
        editingBeat={editingBeat}
        beat1={plan?.beat1 ?? null}
        beat2={plan?.beat2 ?? null}
        planning={Boolean(planning)}
        pending={pending}
        available={available}
        countdown={
          match?.state.phase === "planning" ? formatCountdown(remainingMs) : "—"
        }
        onSelect={(next) => setIntent(next)}
        onSelectBeat={setEditingBeat}
        onPass={() => {
          if (!pending && planning) void saveSlot({ type: "pass" });
        }}
        onClear={() => void clearSlot()}
        onLockIn={() => void lockIn()}
      />
    </main>
  );
}

export interface ResolutionPlayback {
  log: ResolutionLog;
  stepIndex: number;
}

function deriveTimeline(
  playback: ResolutionPlayback | null,
  planningIntent: AbilityIntent | null,
): {
  beat: BeatIndex | null;
  active: AbilityCategory | null;
  completed: AbilityCategory[];
} {
  if (!playback || playback.stepIndex >= playback.log.steps.length) {
    return {
      beat: null,
      active: planningIntent ? intentCategory(planningIntent) : null,
      completed: [],
    };
  }
  const current = playback.log.steps[playback.stepIndex];
  if (!current) return { beat: null, active: null, completed: [] };

  const completed: AbilityCategory[] = [];
  for (const step of playback.log.steps) {
    if (step.beat !== current.beat) continue;
    const order = ABILITY_CATEGORIES.indexOf(step.step);
    const currentOrder = ABILITY_CATEGORIES.indexOf(current.step);
    if (order >= 0 && order < currentOrder) completed.push(step.step);
  }
  return { beat: current.beat, active: current.step, completed };
}

function intentCategory(intent: Exclude<AbilityIntent, null>): AbilityCategory {
  if (intent === "push") return "disruption";
  if (intent === "move") return "movement";
  if (intent === "seed_heal") return "enhancer";
  if (intent === "hot_coal") return "special";
  if (intent === "hammer_swing") return "damage";
  return "damage";
}

function maybeStartPlayback(
  match: Match,
  seenRef: { current: string | null },
  setPlayback: (value: ResolutionPlayback | null) => void,
  setShowcase: (value: ResolutionLog | null) => void,
  hadPriorMatch: boolean,
): void {
  const resolution = match.state.lastResolution;
  if (!resolution) return;
  const key = `arena:${resolution.arena}:round:${resolution.round}`;
  if (seenRef.current === key) return;
  seenRef.current = key;
  if (!hadPriorMatch) return;
  setShowcase(null);
  setPlayback({ log: resolution, stepIndex: 0 });
}

function formatCountdown(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
}

function liveLabel(status: "connecting" | "live" | "offline"): string {
  if (status === "live") return "Live";
  if (status === "offline") return "Offline";
  return "Connecting";
}
