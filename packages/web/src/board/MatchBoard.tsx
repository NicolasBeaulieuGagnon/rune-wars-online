import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  CROWN,
  isAlive,
  listLegalActions,
  type Match,
  type MatchAction,
} from "@rune-wars/shared";
import Phaser from "phaser";
import { useEffect, useRef } from "react";

const VIEW_WIDTH = 640;
const VIEW_HEIGHT = 560;
const CELL = 64;

const SEAT_COLORS = [0xe36a32, 0x6a9fe0, 0xb7d7a8, 0xd6b06c];

type Intent = "move" | "push" | "attack" | null;

interface BoardProps {
  match: Match;
  playerId: string;
  intent: Intent;
  onAction: (action: MatchAction) => void;
}

interface BoardSync {
  match: Match;
  playerId: string;
  intent: Intent;
  onAction: (action: MatchAction) => void;
}

export function MatchBoard({ match, playerId, intent, onAction }: BoardProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const syncRef = useRef<BoardSync>({ match, playerId, intent, onAction });
  const sceneRef = useRef<MatchBoardScene | null>(null);

  syncRef.current = { match, playerId, intent, onAction };

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const scene = new MatchBoardScene(syncRef);
    sceneRef.current = scene;

    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent,
      width: VIEW_WIDTH,
      height: VIEW_HEIGHT,
      backgroundColor: "#120e0b",
      banner: false,
      audio: { noAudio: true },
      scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH,
      },
      scene,
    });

    return () => {
      sceneRef.current = null;
      game.destroy(true);
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.redraw();
  }, [match, playerId, intent]);

  return <div ref={containerRef} className="board" data-testid="match-board" />;
}

class MatchBoardScene extends Phaser.Scene {
  private readonly sync: { current: BoardSync };
  private readonly layer = {
    marks: null as Phaser.GameObjects.Graphics | null,
    pieces: null as Phaser.GameObjects.Container | null,
    hud: null as Phaser.GameObjects.Text | null,
  };

  constructor(sync: { current: BoardSync }) {
    super("match-board");
    this.sync = sync;
  }

  create(): void {
    const gridWidth = BOARD_WIDTH * CELL;
    const gridHeight = BOARD_HEIGHT * CELL;
    const originX = (VIEW_WIDTH - gridWidth) / 2;
    const originY = 56;

    this.add
      .text(VIEW_WIDTH / 2, 14, "Crossroads Arena", {
        fontFamily: "Georgia, serif",
        fontSize: "22px",
        color: "#f4ecdf",
      })
      .setOrigin(0.5, 0);

    const grid = this.add.graphics();
    grid.fillStyle(0x241910, 1);
    grid.fillRect(originX, originY, gridWidth, gridHeight);
    grid.lineStyle(1, 0xd6b06c, 0.8);

    for (let x = 0; x <= BOARD_WIDTH; x += 1) {
      const lineX = originX + x * CELL;
      grid.lineBetween(lineX, originY, lineX, originY + gridHeight);
    }
    for (let y = 0; y <= BOARD_HEIGHT; y += 1) {
      const lineY = originY + y * CELL;
      grid.lineBetween(originX, lineY, originX + gridWidth, lineY);
    }

    const crownX = originX + CROWN.x * CELL + CELL / 2;
    const crownY = originY + CROWN.y * CELL + CELL / 2;
    grid.fillStyle(0xd6b06c, 0.35);
    grid.fillCircle(crownX, crownY, CELL * 0.32);
    grid.lineStyle(2, 0xe0b56a, 1);
    grid.strokeCircle(crownX, crownY, CELL * 0.32);

    this.layer.marks = this.add.graphics();
    this.layer.pieces = this.add.container(0, 0);
    this.layer.hud = this.add
      .text(VIEW_WIDTH / 2, originY + gridHeight + 12, "", {
        fontFamily: "Georgia, serif",
        fontSize: "14px",
        color: "#b5a694",
        align: "center",
      })
      .setOrigin(0.5, 0);

    this.input.on("gameobjectdown", (_pointer: Phaser.Input.Pointer, object: Phaser.GameObjects.GameObject) => {
      const action = object.getData("action") as MatchAction | undefined;
      if (action) this.sync.current.onAction(action);
    });

    this.redraw();
  }

  redraw(): void {
    if (!this.layer.marks || !this.layer.pieces || !this.layer.hud) return;

    const { match, playerId, intent } = this.sync.current;
    const gridWidth = BOARD_WIDTH * CELL;
    const gridHeight = BOARD_HEIGHT * CELL;
    const originX = (VIEW_WIDTH - gridWidth) / 2;
    const originY = 56;

    this.layer.marks.clear();
    this.layer.pieces.removeAll(true);

    const legal = listLegalActions(match.state, playerId);
    const moveTargets = legal.filter((action) => action.type === "move");
    const pushTargets = new Set(
      legal.filter((action) => action.type === "push").map((action) => action.targetId),
    );
    const attackTargets = new Set(
      legal.filter((action) => action.type === "attack").map((action) => action.targetId),
    );

    if (intent === "move") {
      for (const action of moveTargets) {
        const x = originX + action.to.x * CELL;
        const y = originY + action.to.y * CELL;
        this.layer.marks.fillStyle(0x6a9fe0, 0.35);
        this.layer.marks.fillRect(x + 4, y + 4, CELL - 8, CELL - 8);
        const hit = this.add
          .rectangle(x + CELL / 2, y + CELL / 2, CELL - 8, CELL - 8, 0x6a9fe0, 0.001)
          .setInteractive({ useHandCursor: true });
        hit.setData("action", action);
        this.layer.pieces.add(hit);
      }
    }

    for (const fighter of match.state.fighters) {
      if (!isAlive(fighter)) continue;
      const x = originX + fighter.x * CELL + CELL / 2;
      const y = originY + fighter.y * CELL + CELL / 2;
      const color = SEAT_COLORS[fighter.seat] ?? 0xe0b56a;
      const active = fighter.playerId === match.state.activePlayerId;
      const claimed = fighter.playerId === match.state.crownClaimPlayerId;

      if (intent === "push" && pushTargets.has(fighter.playerId)) {
        this.layer.marks.lineStyle(3, 0xb7d7a8, 1);
        this.layer.marks.strokeCircle(x, y, CELL * 0.38);
      }
      if (intent === "attack" && attackTargets.has(fighter.playerId)) {
        this.layer.marks.lineStyle(3, 0xe36a32, 1);
        this.layer.marks.strokeCircle(x, y, CELL * 0.38);
      }

      const body = this.add.circle(x, y, CELL * 0.28, color, 1);
      if (active) {
        body.setStrokeStyle(3, 0xf4ecdf, 1);
      }
      if (
        (intent === "push" && pushTargets.has(fighter.playerId)) ||
        (intent === "attack" && attackTargets.has(fighter.playerId))
      ) {
        body.setInteractive({ useHandCursor: true });
        body.setData(
          "action",
          intent === "push"
            ? ({ type: "push", targetId: fighter.playerId } satisfies MatchAction)
            : ({ type: "attack", targetId: fighter.playerId } satisfies MatchAction),
        );
      }
      this.layer.pieces.add(body);

      const label = this.add
        .text(x, y - 2, `${fighter.displayName.slice(0, 1)}\n${fighter.hp}`, {
          fontFamily: "Georgia, serif",
          fontSize: "14px",
          color: "#120e0b",
          align: "center",
          lineSpacing: -4,
        })
        .setOrigin(0.5);
      this.layer.pieces.add(label);

      if (claimed) {
        const claim = this.add
          .text(x, y + CELL * 0.34, "CLAIM", {
            fontFamily: "Georgia, serif",
            fontSize: "10px",
            color: "#e0b56a",
          })
          .setOrigin(0.5, 0);
        this.layer.pieces.add(claim);
      }
    }

    const active = match.state.fighters.find((fighter) => fighter.playerId === match.state.activePlayerId);
    const claimHolder = match.state.fighters.find(
      (fighter) => fighter.playerId === match.state.crownClaimPlayerId,
    );
    const winner = match.state.fighters.find((fighter) => fighter.playerId === match.state.winnerId);
    if (match.state.status === "finished") {
      this.layer.hud.setText(
        winner ? `${winner.displayName} wins Crossroads Arena` : "Match over",
      );
    } else {
      this.layer.hud.setText(
        [
          `Active: ${active?.displayName ?? "—"}`,
          `Actions left: ${match.state.actionsRemaining}`,
          claimHolder ? `Crown claim: ${claimHolder.displayName}` : "Crown claim: none",
        ].join(" · "),
      );
    }
  }
}
