import { CORNER_SPAWNS, emptyAbilityCharges, STARTING_HP, type Match } from "@rune-wars/shared";
import { MatchBoard } from "../board/MatchBoard.tsx";

const PREVIEW_PLAYER_ID = "preview-p1";

const NAMES = ["Farmer", "Nox", "Ash", "Vesper"] as const;

const PREVIEW_MATCH: Match = {
  id: "preview-match",
  lobbyCode: "PREVIEW",
  version: 1,
  state: {
    status: "active",
    phase: "planning",
    fighters: CORNER_SPAWNS.map((spawn, seat) => ({
      playerId: `preview-p${seat + 1}`,
      displayName: NAMES[seat] ?? `Fighter ${seat + 1}`,
      seat,
      x: spawn.x,
      y: spawn.y,
      hp: STARTING_HP,
      characterId: "farmer" as const,
      abilityCharges: emptyAbilityCharges(),
    })),
    arena: 1,
    arenaWins: {
      "preview-p1": 0,
      "preview-p2": 0,
      "preview-p3": 0,
      "preview-p4": 0,
    },
    round: 1,
    planningDeadlineAt: null,
    readyPlayerIds: [],
    yourPlan: { beat1: null, beat2: null, locked: true },
    effects: [],
    crownClaimPlayerId: null,
    claimWinsAtRound: null,
    winnerId: null,
    isDraw: false,
    lastResolution: null,
    eventLog: [],
  },
};

interface ArenaPreviewScreenProps {
  onBack: () => void;
}

export function ArenaPreviewScreen({ onBack }: ArenaPreviewScreenProps) {
  return (
    <main className="match-arena arena-preview">
      <header className="match-chrome">
        <button type="button" className="secondary" onClick={onBack}>
          Back
        </button>
        <p className="match-chrome-status">Arena preview · no lobby</p>
        <ol className="match-chrome-fighters" aria-label="Preview fighters">
          {PREVIEW_MATCH.state.fighters.map((fighter) => (
            <li key={fighter.playerId} className="filled">
              <strong>{fighter.displayName}</strong>
              <span>Seat {fighter.seat + 1}</span>
            </li>
          ))}
        </ol>
      </header>

      <div className="match-playfield">
        <div className="arena-column">
          <MatchBoard
            match={PREVIEW_MATCH}
            playerId={PREVIEW_PLAYER_ID}
            intent={null}
            editingBeat={1}
            playback={null}
            onAction={() => {}}
          />
        </div>
      </div>
    </main>
  );
}
