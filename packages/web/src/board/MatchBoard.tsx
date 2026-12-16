import {
  ABILITY_CATEGORY_LABELS,
  BOARD_HEIGHT,
  BOARD_WIDTH,
  BOT_STYLE_LABELS,
  CHARACTER_IDS,
  COLLIDING_MOVE_REASON,
  CROWN,
  listLegalPlanActions,
  previewPlanBeats,
  type ActionResult,
  type BeatIndex,
  type CharacterId,
  type Match,
  type MatchFighter,
  type PlannedAction,
} from "@rune-wars/shared";
import Phaser from "phaser";
import { useEffect, useRef } from "react";
import type { ResolutionPlayback } from "../screens/MatchScreen.tsx";

const MIN_ACTION_MS = 400;

const VIEW_WIDTH = 1100;
const VIEW_HEIGHT = 780;
/** Rock sprites are 64×48; top diamond is 64×32. Integer 2× scale keeps pixels crisp. */
const TILE_SCALE = 2;
const TILE_W = 64 * TILE_SCALE;
const TILE_H = 32 * TILE_SCALE;
const ROCK_ORIGIN = { x: 0.5, y: 16 / 48 };

const SEAT_COLORS = [0xe36a32, 0x6a9fe0, 0xb7d7a8, 0xd6b06c];
const BEAT1_COLOR = 0x4ecdc4;
const BEAT2_COLOR = 0xb388ff;
/** Mid-stride of the 6-frame run sheet, so a still ghost still reads as moving. */
const RUN_GHOST_FRAME = 2;
const GHOST_ALPHA = 0.65;
const HOVER_GHOST_ALPHA = 0.5;
/** Lean attack/push ghosts toward the target so they don't sit on the idle sprite. */
const GHOST_NUDGE = 22;

const FARMER_DIRS = [
  "south",
  "south-east",
  "east",
  "north-east",
  "north",
  "north-west",
  "west",
  "south-west",
] as const;
type FarmerDir = (typeof FARMER_DIRS)[number];
const FARMER_FRAME = 128;
/** Art is padded inside 128×128 — scale up so she reads ~tile-sized on the board. */
const FARMER_SCALE = 1.9;
/** Feet land near y≈90 in the 128 frame — anchor there so she sits on the tile center. */
const FARMER_ORIGIN = { x: 0.5, y: 90 / 128 };
/** Nudge down so feet sit into the tile face a bit. */
const FARMER_Y = 12;

/** Pale sandstone vs dark slate — high contrast checker. Cracked ice for the Crown. */
function rockKey(x: number, y: number): "rock_light" | "rock_dark" | "rock_crown" {
  if (x === CROWN.x && y === CROWN.y) return "rock_crown";
  return (x + y) % 2 === 0 ? "rock_light" : "rock_dark";
}

/** Map board delta to 8-way facing (iso: +x → SE, +y → SW). */
function facingFromDelta(dx: number, dy: number): FarmerDir {
  if (dx === 0 && dy === 0) return "south";
  if (dx > 0 && dy === 0) return "south-east";
  if (dx < 0 && dy === 0) return "north-west";
  if (dx === 0 && dy > 0) return "south-west";
  if (dx === 0 && dy < 0) return "north-east";
  if (dx > 0 && dy > 0) return "south";
  if (dx > 0 && dy < 0) return "east";
  if (dx < 0 && dy > 0) return "west";
  return "north";
}

function facingToward(from: { x: number; y: number }, to: { x: number; y: number }): FarmerDir {
  return facingFromDelta(to.x - from.x, to.y - from.y);
}

function samePlannedAction(
  a: PlannedAction | null | undefined,
  b: PlannedAction | null | undefined,
): boolean {
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === "pass" || b.type === "pass") return a.type === b.type;
  return a.to.x === b.to.x && a.to.y === b.to.y;
}

/** Wash the sprite toward the beat color without flattening the pose. */
function ghostTint(color: number): number {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  const mix = (channel: number) => Math.round(channel * 0.35 + 255 * 0.65);
  return (mix(r) << 16) | (mix(g) << 8) | mix(b);
}

function planGhostArt(
  action: PlannedAction,
  from: { x: number; y: number },
  actorAt: { x: number; y: number },
  aimAt: { x: number; y: number } | null,
  characterId: CharacterId = "farmer",
): { key: string; frame: number } | null {
  if (action.type === "move") {
    return { key: `${characterId}_run_${facingToward(from, actorAt)}`, frame: RUN_GHOST_FRAME };
  }
  if ((action.type === "attack" || action.type === "scythe_hit" || action.type === "hammer_swing") && aimAt) {
    const prefix =
      action.type === "scythe_hit" ? `${characterId}_attack_alt` : `${characterId}_attack`;
    return { key: `${prefix}_${facingToward(actorAt, aimAt)}`, frame: 0 };
  }
  if (action.type === "push" && aimAt) {
    return { key: `${characterId}_push_${facingToward(actorAt, aimAt)}`, frame: 0 };
  }
  if ((action.type === "seed_heal" || action.type === "hot_coal") && aimAt) {
    return { key: `${characterId}_battle_idle_${facingToward(actorAt, aimAt)}`, frame: 0 };
  }
  return null;
}

/** Cell this beat is planned from: current tile, or the tile beat 1 already claims. */
function actorCellForBeat(
  match: Match,
  playerId: string,
  beat: BeatIndex,
): { x: number; y: number } | null {
  const actor = match.state.fighters.find((fighter) => fighter.playerId === playerId);
  if (!actor) return null;
  const here = { x: actor.x, y: actor.y };
  if (beat === 1) return here;
  const prior = previewPlanBeats(match.state.fighters, playerId, match.state.yourPlan)?.beats.find(
    (entry) => entry.beat === 1,
  );
  return prior?.actorAt ?? here;
}

export type AbilityIntent =
  | "move"
  | "push"
  | "attack"
  | "scythe_hit"
  | "seed_heal"
  | "hammer_swing"
  | "hot_coal"
  | null;

const RUN_FRAME_COUNT: Record<CharacterId, number> = { farmer: 6, smith: 9 };
const BATTLE_IDLE_FRAME_COUNT = 9;

interface BoardProps {
  match: Match;
  playerId: string;
  intent: AbilityIntent;
  editingBeat: BeatIndex;
  playback: ResolutionPlayback | null;
  onPlaybackStepDone?: () => void;
  onAction: (action: PlannedAction) => void;
}

interface BoardSync {
  match: Match;
  playerId: string;
  intent: AbilityIntent;
  editingBeat: BeatIndex;
  playback: ResolutionPlayback | null;
  onPlaybackStepDone?: () => void;
  onAction: (action: PlannedAction) => void;
}

export function MatchBoard({
  match,
  playerId,
  intent,
  editingBeat,
  playback,
  onPlaybackStepDone,
  onAction,
}: BoardProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const syncRef = useRef<BoardSync>({
    match,
    playerId,
    intent,
    editingBeat,
    playback,
    onPlaybackStepDone,
    onAction,
  });
  const sceneRef = useRef<MatchBoardScene | null>(null);

  syncRef.current = {
    match,
    playerId,
    intent,
    editingBeat,
    playback,
    onPlaybackStepDone,
    onAction,
  };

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
      backgroundColor: "#0d0b0a",
      banner: false,
      audio: { noAudio: true },
      render: {
        pixelArt: true,
        antialias: false,
        roundPixels: true,
      },
      scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH,
        parent,
        expandParent: false,
      },
      scene,
    });

    const observer = new ResizeObserver(() => {
      game.scale.refresh();
    });
    observer.observe(parent);

    return () => {
      observer.disconnect();
      sceneRef.current = null;
      game.destroy(true);
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.redraw();
  }, [match, playerId, intent, editingBeat]);

  useEffect(() => {
    sceneRef.current?.handlePlayback(playback);
  }, [playback]);

  return <div ref={containerRef} className="board pixel-art" data-testid="match-board" />;
}

type FighterPose = "battle_idle" | "run" | "attack" | "push" | "pushed" | "hit" | "down";

interface FighterView {
  root: Phaser.GameObjects.Container;
  sprite: Phaser.GameObjects.Sprite;
  seatRing: Phaser.GameObjects.Ellipse;
  label: Phaser.GameObjects.Text;
  claim: Phaser.GameObjects.Text;
  hp: Phaser.GameObjects.Arc[];
  characterId: CharacterId;
  facing: FarmerDir;
  pose: FighterPose;
  cell: { x: number; y: number };
  baseScale: number;
}

class MatchBoardScene extends Phaser.Scene {
  private readonly sync: { current: BoardSync };
  private readonly layer = {
    scenery: null as Phaser.GameObjects.Container | null,
    overlay: null as Phaser.GameObjects.Graphics | null,
    marks: null as Phaser.GameObjects.Graphics | null,
    fx: null as Phaser.GameObjects.Container | null,
    fighters: null as Phaser.GameObjects.Container | null,
    hud: null as Phaser.GameObjects.Text | null,
  };
  private readonly fighterViews = new Map<string, FighterView>();
  private origin = { x: VIEW_WIDTH / 2, y: 148 };
  private animating = false;
  private playbackToken = 0;
  private lastPlaybackKey: string | null = null;
  /** Phaser installs `tweens` only after the scene starts. */
  private booted = false;
  private readonly planGhosts: Phaser.GameObjects.Container[] = [];
  private hoverGhost: Phaser.GameObjects.Container | null = null;
  private hoveredAction: PlannedAction | null = null;
  /** Tile the action being aimed is launched from (after earlier beats). */
  private planActorCell: { x: number; y: number } | null = null;

  constructor(sync: { current: BoardSync }) {
    super("match-board");
    this.sync = sync;
  }

  preload(): void {
    this.load.image("rock_light", "/tiles/rock_light.png");
    this.load.image("rock_dark", "/tiles/rock_dark.png");
    this.load.image("rock_crown", "/tiles/rock_crown.png");

    for (const characterId of CHARACTER_IDS) {
      const folder = characterId;
      for (const dir of FARMER_DIRS) {
        this.load.spritesheet(
          `${characterId}_battle_idle_${dir}`,
          `/characters/${folder}/battle_idle_${dir}.png`,
          {
            frameWidth: FARMER_FRAME,
            frameHeight: FARMER_FRAME,
          },
        );
        this.load.spritesheet(`${characterId}_run_${dir}`, `/characters/${folder}/run_${dir}.png`, {
          frameWidth: FARMER_FRAME,
          frameHeight: FARMER_FRAME,
        });
        this.load.image(`${characterId}_attack_${dir}`, `/characters/${folder}/attack_${dir}.png`);
        this.load.image(
          `${characterId}_attack_alt_${dir}`,
          `/characters/${folder}/attack_alt_${dir}.png`,
        );
        this.load.image(`${characterId}_push_${dir}`, `/characters/${folder}/push_${dir}.png`);
        this.load.image(`${characterId}_pushed_${dir}`, `/characters/${folder}/pushed_${dir}.png`);
        this.load.image(`${characterId}_hit_${dir}`, `/characters/${folder}/hit_${dir}.png`);
        this.load.image(`${characterId}_down_${dir}`, `/characters/${folder}/down_${dir}.png`);
      }
    }
  }

  create(): void {
    this.layer.scenery = this.add.container(0, 0);
    this.layer.overlay = this.add.graphics();
    this.layer.marks = this.add.graphics();
    this.layer.fx = this.add.container(0, 0);
    this.layer.fighters = this.add.container(0, 0);
    this.layer.hud = this.add
      .text(VIEW_WIDTH / 2, VIEW_HEIGHT - 22, "", {
        fontFamily: "Georgia, serif",
        fontSize: "13px",
        color: "#b5a694",
        align: "center",
      })
      .setOrigin(0.5, 0);

    for (const characterId of CHARACTER_IDS) {
      const runEnd = RUN_FRAME_COUNT[characterId] - 1;
      for (const dir of FARMER_DIRS) {
        const idleKey = `${characterId}_battle_idle_${dir}`;
        if (!this.anims.exists(idleKey)) {
          this.anims.create({
            key: idleKey,
            frames: this.anims.generateFrameNumbers(idleKey, {
              start: 0,
              end: BATTLE_IDLE_FRAME_COUNT - 1,
            }),
            frameRate: 8,
            repeat: -1,
          });
        }
        const runKey = `${characterId}_run_${dir}`;
        if (!this.anims.exists(runKey)) {
          this.anims.create({
            key: runKey,
            frames: this.anims.generateFrameNumbers(runKey, { start: 0, end: runEnd }),
            frameRate: 10,
            repeat: -1,
          });
        }
        const swipeKey = `${characterId}_swipe_${dir}`;
        if (!this.anims.exists(swipeKey)) {
          this.anims.create({
            key: swipeKey,
            frames: [
              { key: `${characterId}_attack_${dir}` },
              { key: `${characterId}_attack_alt_${dir}` },
            ],
            frameRate: 7,
            repeat: 0,
          });
        }
      }
    }

    this.input.setDefaultCursor("url(/cursors/pointer.png) 2 2, auto");

    this.drawGround();

    this.input.on("gameobjectdown", (_pointer: Phaser.Input.Pointer, object: Phaser.GameObjects.GameObject) => {
      const action = object.getData("action") as PlannedAction | undefined;
      if (action) this.sync.current.onAction(action);
    });

    this.booted = true;
    this.redraw();
    this.handlePlayback(this.sync.current.playback);
  }

  handlePlayback(playback: ResolutionPlayback | null): void {
    if (!this.booted || !this.tweens) return;

    const key = playback
      ? `${playback.log.arena}:${playback.log.round}:${playback.stepIndex}`
      : "null";
    if (key === this.lastPlaybackKey && playback) return;
    this.lastPlaybackKey = key;

    this.playbackToken += 1;
    const token = this.playbackToken;
    this.tweens.killAll();
    this.animating = false;

    for (const view of this.fighterViews.values()) {
      view.sprite.clearTint();
      view.sprite.setAngle(0);
      view.sprite.setScale(view.baseScale);
    }

    this.redraw();

    if (!playback || playback.stepIndex >= playback.log.steps.length) return;
    const step = playback.log.steps[playback.stepIndex];
    if (!step || step.results.length === 0) return;

    this.animating = true;
    void this.playStep(step, token);
  }

  private drawGround(): void {
    if (!this.layer.scenery || !this.layer.overlay) return;
    this.layer.scenery.removeAll(true);
    this.layer.overlay.clear();

    for (let sum = 0; sum <= BOARD_WIDTH + BOARD_HEIGHT - 2; sum += 1) {
      for (let x = 0; x < BOARD_WIDTH; x += 1) {
        const y = sum - x;
        if (y < 0 || y >= BOARD_HEIGHT) continue;
        const center = this.tileCenter(x, y);
        const key = rockKey(x, y);
        const tile = this.add
          .image(center.x, center.y, key)
          .setScale(TILE_SCALE)
          .setOrigin(ROCK_ORIGIN.x, ROCK_ORIGIN.y);
        this.layer.scenery.add(tile);

        if (key === "rock_crown") {
          strokeDiamond(this.layer.overlay, center.x, center.y, TILE_W - 10, TILE_H - 6, 0xe0b56a, 0.9);
          this.layer.overlay.fillStyle(0xd6b06c, 0.2);
          this.layer.overlay.fillCircle(center.x, center.y, TILE_H * 0.32);
        }
      }
    }
  }

  private tileCenter(x: number, y: number): { x: number; y: number } {
    return {
      x: this.origin.x + (x - y) * (TILE_W / 2),
      y: this.origin.y + (x + y) * (TILE_H / 2),
    };
  }

  redraw(): void {
    if (!this.layer.marks || !this.layer.fx || !this.layer.fighters || !this.layer.hud) return;
    if (this.animating) return;

    const { match, playerId, intent, editingBeat, playback } = this.sync.current;
    this.layer.marks.clear();
    this.layer.fx.removeAll(true);
    this.clearPlanGhosts();

    const targeting = Boolean(intent);
    this.input.setDefaultCursor(
      targeting ? "url(/cursors/crosshair.png) 16 16, crosshair" : "url(/cursors/pointer.png) 2 2, auto",
    );

    const fighters = playbackFighters(match, playback);
    const plan = match.state.yourPlan;
    const legal = listLegalPlanActions(match.state, playerId, editingBeat, plan);
    const planning = match.state.status === "active" && match.state.phase === "planning" && !plan?.locked;
    this.planActorCell = planning && !playback ? actorCellForBeat(match, playerId, editingBeat) : null;
    if (!planning || !intent || playback) this.hoveredAction = null;

    if (planning && intent) {
      const color =
        intent === "move"
          ? 0x6a9fe0
          : intent === "push"
            ? 0xb7d7a8
            : intent === "seed_heal"
              ? 0xd4a84b
              : intent === "hot_coal"
                ? 0x9b7bd4
                : intent === "scythe_hit"
                  ? 0xc45a28
                  : 0xe36a32;
      for (const action of legal) {
        if (action.type !== intent) continue;
        this.addTileTarget(action, color, intent === "move" ? 0.35 : 0.32);
      }
    }

    if (!playback) {
      for (const effect of match.state.effects ?? []) {
        const c = this.tileCenter(effect.x, effect.y);
        if (effect.type === "seed_heal") {
          fillDiamond(this.layer.marks, c.x, c.y, TILE_W - 18, TILE_H - 10, 0xd4a84b, 0.45);
          this.layer.marks.fillStyle(0x6f9b4a, 0.9);
          this.layer.marks.fillCircle(c.x, c.y - 2, 5);
        } else if (effect.type === "hot_coal") {
          fillDiamond(this.layer.marks, c.x, c.y, TILE_W - 18, TILE_H - 10, 0xe36a32, 0.5);
          this.layer.marks.fillStyle(0xff6a3a, 0.95);
          this.layer.marks.fillCircle(c.x, c.y - 2, 5);
        }
      }
    }

    if (playback && playback.stepIndex < playback.log.steps.length) {
      const step = playback.log.steps[playback.stepIndex];
      if (step) {
        for (const result of step.results) {
          if (!result.to) continue;
          const c = this.tileCenter(result.to.x, result.to.y);
          fillDiamond(
            this.layer.marks,
            c.x,
            c.y,
            TILE_W - 8,
            TILE_H - 4,
            result.success ? 0xb7d7a8 : 0xe36a32,
            0.3,
          );
        }
      }
    }

    if (!playback) {
      this.drawPlanGhosts(match, playerId);
    }

    const aliveIds = new Set(fighters.map((f) => f.playerId));
    for (const [id, view] of this.fighterViews) {
      if (!aliveIds.has(id)) {
        view.root.destroy(true);
        this.fighterViews.delete(id);
      }
    }

    const poses = this.resolvePoses(match, fighters);
    const sorted = [...fighters].sort((a, b) => a.x + a.y - (b.x + b.y));
    for (const fighter of sorted) {
      this.syncFighter(fighter, match, poses.get(fighter.playerId) ?? { pose: "battle_idle", facing: null });
    }
    this.sortFighters();
    this.syncHoverGhost();

    const claimHolder = match.state.fighters.find(
      (fighter) => fighter.playerId === match.state.crownClaimPlayerId,
    );
    const winner = match.state.fighters.find((fighter) => fighter.playerId === match.state.winnerId);
    if (match.state.status === "finished") {
      this.layer.hud.setText(
        match.state.isDraw
          ? "Draw — every fighter fell together"
          : winner
            ? `${winner.displayName} wins Crossroads Arena`
            : "Match over",
      );
    } else if (playback && playback.stepIndex < playback.log.steps.length) {
      const step = playback.log.steps[playback.stepIndex]!;
      this.layer.hud.setText(
        `Arena ${playback.log.arena} · Round ${playback.log.round} · Beat ${step.beat} · ${ABILITY_CATEGORY_LABELS[step.step]}`,
      );
    } else {
      this.layer.hud.setText(
        [
          `Arena ${match.state.arena}`,
          `Round ${match.state.round}`,
          `${match.state.readyPlayerIds.length} ready`,
          claimHolder ? `Crown: ${claimHolder.displayName}` : "Crown: open",
        ].join(" · "),
      );
    }
  }

  private resolvePoses(
    match: Match,
    fighters: MatchFighter[],
  ): Map<string, { pose: FighterPose; facing: FarmerDir | null }> {
    const poses = new Map<string, { pose: FighterPose; facing: FarmerDir | null }>();
    for (const fighter of fighters) {
      if (fighter.hp <= 0) {
        poses.set(fighter.playerId, { pose: "down", facing: null });
      }
    }

    if (match.state.status === "finished") {
      for (const fighter of fighters) {
        if (fighter.hp <= 0) poses.set(fighter.playerId, { pose: "down", facing: null });
      }
    }

    return poses;
  }

  private async playStep(
    step: { beat: BeatIndex; results: ActionResult[]; fighters: MatchFighter[] },
    token: number,
  ): Promise<void> {
    const started = this.time.now;
    await Promise.all(step.results.map((result) => this.playResult(result, token)));

    const elapsed = this.time.now - started;
    if (elapsed < MIN_ACTION_MS) await this.waitMs(MIN_ACTION_MS - elapsed, token);
    if (token !== this.playbackToken) return;

    // Snap board to post-step state (HP / eliminations) before advancing.
    this.animating = false;
    const remaining = new Set(step.fighters.map((fighter) => fighter.playerId));
    for (const [id, view] of this.fighterViews) {
      if (!remaining.has(id)) {
        view.root.destroy(true);
        this.fighterViews.delete(id);
      }
    }
    for (const fighter of step.fighters) {
      const view = this.fighterViews.get(fighter.playerId);
      if (!view) continue;
      view.cell = { x: fighter.x, y: fighter.y };
      if (fighter.hp <= 0) {
        view.root.setVisible(false);
        continue;
      }
      view.root.setVisible(true);
      this.applyFarmerPose(view, "battle_idle", view.facing);
      if (fighter.x >= 0) {
        const c = this.tileCenter(fighter.x, fighter.y);
        view.root.setPosition(c.x, c.y);
      }
      for (let i = 0; i < view.hp.length; i += 1) {
        view.hp[i]!.setVisible(i < fighter.hp);
      }
    }

    this.sync.current.onPlaybackStepDone?.();
  }

  private async playResult(result: ActionResult, token: number): Promise<void> {
    if (token !== this.playbackToken) return;
    const action = result.action;

    if (action.type === "pass") {
      await this.waitMs(MIN_ACTION_MS, token);
      return;
    }

    if (
      !result.success &&
      action.type === "move" &&
      result.reason === COLLIDING_MOVE_REASON &&
      result.from &&
      result.to
    ) {
      await this.animateMoveBump(result.playerId, result.from, result.to, token);
      return;
    }

    if (!result.success) {
      const actor = this.fighterViews.get(result.playerId);
      if (actor) {
        this.floatCombatText(actor.root.x, actor.root.y, result.reason ?? "Failed", "#e36a32");
      }
      await this.waitMs(MIN_ACTION_MS, token);
      return;
    }

    if (action.type === "move" && result.from && result.to) {
      await this.animateMove(result.playerId, result.from, result.to, token);
      if (result.heal > 0) {
        const view = this.fighterViews.get(result.playerId);
        if (view) this.floatCombatText(view.root.x, view.root.y, `+${result.heal}`, "#b7d7a8");
      }
      return;
    }

    if (action.type === "attack" || action.type === "scythe_hit") {
      await this.animateAttack(result, token);
      return;
    }

    if (action.type === "hammer_swing") {
      await this.animateAttack(result, token);
      if (token !== this.playbackToken) return;
      const target = result.targetId ? this.fighterViews.get(result.targetId) : undefined;
      const pushed =
        Boolean(target && result.to) &&
        (target!.cell.x !== result.to!.x || target!.cell.y !== result.to!.y);
      if (pushed) {
        await this.animatePush({ ...result, damage: 0 }, token);
      }
      return;
    }

    if (action.type === "push") {
      await this.animatePush(result, token);
      return;
    }

    if (action.type === "seed_heal" && result.to) {
      const actor = this.fighterViews.get(result.playerId);
      if (actor) {
        this.floatCombatText(actor.root.x, actor.root.y - 18, "seed", "#d4a84b");
      }
      if (this.layer.marks) {
        const c = this.tileCenter(result.to.x, result.to.y);
        fillDiamond(this.layer.marks, c.x, c.y, TILE_W - 18, TILE_H - 10, 0xd4a84b, 0.45);
      }
      await this.waitMs(MIN_ACTION_MS, token);
      return;
    }

    if (action.type === "hot_coal" && result.to) {
      const actor = this.fighterViews.get(result.playerId);
      if (actor) {
        this.floatCombatText(actor.root.x, actor.root.y - 18, "coal", "#e36a32");
      }
      if (this.layer.marks) {
        const c = this.tileCenter(result.to.x, result.to.y);
        fillDiamond(this.layer.marks, c.x, c.y, TILE_W - 18, TILE_H - 10, 0xe36a32, 0.5);
      }
      await this.waitMs(MIN_ACTION_MS, token);
      return;
    }

    await this.waitMs(MIN_ACTION_MS, token);
  }

  private async animateMove(
    playerId: string,
    from: { x: number; y: number },
    to: { x: number; y: number },
    token: number,
  ): Promise<void> {
    const view = this.fighterViews.get(playerId);
    if (!view) {
      await this.waitMs(MIN_ACTION_MS, token);
      return;
    }

    const start = this.tileCenter(from.x, from.y);
    const end = this.tileCenter(to.x, to.y);
    const facing = facingToward(from, to);
    const dist = Math.max(1, Math.abs(to.x - from.x) + Math.abs(to.y - from.y));
    const duration = Math.max(MIN_ACTION_MS, dist * 280);

    view.root.setPosition(start.x, start.y);
    view.cell = { ...from };
    this.applyFarmerPose(view, "run", facing);

    await this.tweenPromise(
      {
        targets: view.root,
        x: end.x,
        y: end.y,
        duration,
        ease: "Sine.easeInOut",
        onUpdate: () => {
          this.sortFighters();
        },
      },
      token,
    );
    if (token !== this.playbackToken) return;

    view.cell = { ...to };
    this.applyFarmerPose(view, "battle_idle", facing);
  }

  /**
   * Contested tile: both fighters run in, show the hit frame where they meet,
   * then bounce back to the tiles they started on.
   */
  private async animateMoveBump(
    playerId: string,
    from: { x: number; y: number },
    to: { x: number; y: number },
    token: number,
  ): Promise<void> {
    const view = this.fighterViews.get(playerId);
    if (!view) {
      await this.waitMs(MIN_ACTION_MS, token);
      return;
    }

    const start = this.tileCenter(from.x, from.y);
    const end = this.tileCenter(to.x, to.y);
    // Stop short of the tile center so the two sprites meet instead of stacking.
    const meetRatio = 0.58;
    const meet = {
      x: start.x + (end.x - start.x) * meetRatio,
      y: start.y + (end.y - start.y) * meetRatio,
    };
    const facing = facingToward(from, to);

    view.root.setPosition(start.x, start.y);
    view.cell = { ...from };
    this.applyFarmerPose(view, "run", facing);

    await this.tweenPromise(
      {
        targets: view.root,
        x: meet.x,
        y: meet.y,
        duration: 240,
        ease: "Sine.easeIn",
        onUpdate: () => {
          this.sortFighters();
        },
      },
      token,
    );
    if (token !== this.playbackToken) return;

    this.applyFarmerPose(view, "hit", facing);
    await this.waitMs(280, token);
    if (token !== this.playbackToken) return;

    await this.tweenPromise(
      {
        targets: view.root,
        x: start.x,
        y: start.y,
        duration: 340,
        ease: Phaser.Math.Easing.Back.Out,
        onUpdate: () => {
          this.sortFighters();
        },
      },
      token,
    );
    if (token !== this.playbackToken) return;

    view.root.setPosition(start.x, start.y);
    view.cell = { ...from };
    this.applyFarmerPose(view, "battle_idle", facing);
  }

  private async animateAttack(result: ActionResult, token: number): Promise<void> {
    const actor = this.fighterViews.get(result.playerId);
    const target = result.targetId ? this.fighterViews.get(result.targetId) : undefined;
    if (!actor) {
      await this.waitMs(MIN_ACTION_MS, token);
      return;
    }

    const aim =
      result.success && result.to
        ? result.to
        : result.action.type !== "pass"
          ? result.action.to
          : { x: actor.cell.x, y: actor.cell.y };
    const facing = facingToward(actor.cell, aim);
    this.applyFarmerPose(actor, "attack", facing);

    if (target) {
      const hitFacing = facingToward(target.cell, actor.cell);
      this.applyFarmerPose(target, "hit", hitFacing);
      this.floatCombatText(
        target.root.x,
        target.root.y,
        result.damage > 0 ? `took ${result.damage} damage` : "hit",
        "#e36a32",
      );
      this.blinkRed(target, token);
      this.wiggleHit(target, token);
      if (result.damage > 0) {
        const visible = target.hp.filter((pip) => pip.visible).length;
        const next = Math.max(0, visible - result.damage);
        for (let i = 0; i < target.hp.length; i += 1) {
          target.hp[i]!.setVisible(i < next);
        }
      }
    }

    await this.waitMs(MIN_ACTION_MS, token);
    if (token !== this.playbackToken) return;
    this.applyFarmerPose(actor, "battle_idle", facing);
    if (target) this.applyFarmerPose(target, "battle_idle", target.facing);
  }

  private async animatePush(result: ActionResult, token: number): Promise<void> {
    const actor = this.fighterViews.get(result.playerId);
    const target = result.targetId ? this.fighterViews.get(result.targetId) : undefined;
    if (!actor || !target || !result.to) {
      await this.waitMs(MIN_ACTION_MS, token);
      return;
    }

    const pushFacing = facingToward(actor.cell, target.cell);
    const travelFacing = facingToward(target.cell, result.to);
    const end = this.tileCenter(result.to.x, result.to.y);
    const duration = Math.max(MIN_ACTION_MS, 480);

    this.applyFarmerPose(actor, "push", pushFacing);
    this.applyFarmerPose(target, "pushed", travelFacing);

    const scaleUp = this.tweenPromise(
      {
        targets: actor.sprite,
        scaleX: actor.baseScale * 1.18,
        scaleY: actor.baseScale * 1.18,
        duration: duration * 0.45,
        yoyo: true,
        ease: "Sine.easeOut",
      },
      token,
    );
    const scaleDown = this.tweenPromise(
      {
        targets: target.sprite,
        scaleX: target.baseScale * 0.82,
        scaleY: target.baseScale * 0.82,
        duration: duration * 0.45,
        yoyo: true,
        ease: "Sine.easeOut",
      },
      token,
    );
    const slide = this.tweenPromise(
      {
        targets: target.root,
        x: end.x,
        y: end.y,
        duration,
        ease: "Sine.easeOut",
        onUpdate: () => {
          this.sortFighters();
        },
      },
      token,
    );

    if (result.damage > 0) {
      this.floatCombatText(target.root.x, target.root.y, `took ${result.damage} damage`, "#e36a32");
      this.blinkRed(target, token);
      this.wiggleHit(target, token);
    } else {
      this.floatCombatText(target.root.x, target.root.y, "pushed", "#b7d7a8");
    }

    await Promise.all([scaleUp, scaleDown, slide]);
    if (token !== this.playbackToken) return;

    target.cell = { ...result.to };
    actor.sprite.setScale(actor.baseScale);
    target.sprite.setScale(target.baseScale);
    this.applyFarmerPose(actor, "battle_idle", pushFacing);
    this.applyFarmerPose(target, "battle_idle", travelFacing);
  }

  private floatCombatText(x: number, y: number, message: string, color: string): void {
    if (!this.layer.fx) return;
    const text = this.add
      .text(x, y - 96, message, {
        fontFamily: "Georgia, serif",
        fontSize: "15px",
        color,
        backgroundColor: "#120e0bcc",
        padding: { x: 6, y: 3 },
      })
      .setOrigin(0.5, 1)
      .setDepth(1000);
    this.layer.fx.add(text);
    this.tweens.add({
      targets: text,
      y: y - 150,
      alpha: 0,
      duration: 700,
      ease: "Sine.easeOut",
      onComplete: () => text.destroy(),
    });
  }

  private blinkRed(view: FighterView, token: number): void {
    let flashes = 0;
    const tick = () => {
      if (token !== this.playbackToken) {
        view.sprite.clearTint();
        return;
      }
      view.sprite.setTint(flashes % 2 === 0 ? 0xff3a3a : 0xffffff);
      flashes += 1;
      if (flashes < 6) {
        this.time.delayedCall(70, tick);
      } else {
        view.sprite.clearTint();
      }
    };
    tick();
  }

  private wiggleHit(view: FighterView, token: number): void {
    this.tweens.add({
      targets: view.sprite,
      angle: { from: -10, to: 10 },
      duration: 70,
      yoyo: true,
      repeat: 3,
      ease: "Sine.easeInOut",
      onComplete: () => {
        if (token === this.playbackToken) view.sprite.setAngle(0);
      },
    });
  }

  private waitMs(ms: number, token: number): Promise<void> {
    return new Promise((resolve) => {
      this.time.delayedCall(ms, () => {
        if (token !== this.playbackToken) {
          resolve();
          return;
        }
        resolve();
      });
    });
  }

  private tweenPromise(
    config: Phaser.Types.Tweens.TweenBuilderConfig,
    token: number,
  ): Promise<void> {
    return new Promise((resolve) => {
      if (token !== this.playbackToken) {
        resolve();
        return;
      }
      this.tweens.add({
        ...config,
        onComplete: () => resolve(),
      });
    });
  }

  private syncFighter(
    fighter: MatchFighter,
    match: Match,
    resolved: { pose: FighterPose; facing: FarmerDir | null },
  ): void {
    if (!this.layer.fighters) return;
    const c = this.tileCenter(fighter.x, fighter.y);
    const color = SEAT_COLORS[fighter.seat] ?? 0xe0b56a;
    const ready = match.state.readyPlayerIds.includes(fighter.playerId);
    const claimed = fighter.playerId === match.state.crownClaimPlayerId;
    const dead = fighter.hp <= 0;

    let view = this.fighterViews.get(fighter.playerId);
    const spawnFacing = facingToward(fighter, CROWN);
    const characterId: CharacterId = fighter.characterId ?? "farmer";
    if (!view) {
      const root = this.add.container(c.x, c.y);
      const seatRing = this.add.ellipse(0, FARMER_Y - 8, 52, 20, color, 0.35);
      seatRing.setStrokeStyle(2, color, 0.9);
      const sprite = this.add
        .sprite(0, FARMER_Y, `${characterId}_battle_idle_${spawnFacing}`, 0)
        .setScale(FARMER_SCALE)
        .setOrigin(FARMER_ORIGIN.x, FARMER_ORIGIN.y);
      // Name above HP, both above the head (offsets relative to feet on tile center).
      const label = this.add
        .text(0, -118, fighterName(fighter), {
          fontFamily: "Georgia, serif",
          fontSize: "13px",
          color: "#f4ecdf",
          backgroundColor: "#120e0bcc",
          padding: { x: 5, y: 2 },
        })
        .setOrigin(0.5, 1);
      const hp: Phaser.GameObjects.Arc[] = [];
      for (let i = 0; i < 3; i += 1) {
        const pip = this.add.circle(-12 + i * 12, -104, 5, 0xe36a32, 1);
        pip.setStrokeStyle(2, 0x000000, 1);
        hp.push(pip);
      }
      const claim = this.add
        .text(0, -90, "CLAIM", {
          fontFamily: "Georgia, serif",
          fontSize: "10px",
          color: "#e0b56a",
        })
        .setOrigin(0.5, 0)
        .setVisible(false);
      root.add([seatRing, sprite, label, ...hp, claim]);
      this.layer.fighters.add(root);
      view = {
        root,
        sprite,
        seatRing,
        label,
        claim,
        hp,
        characterId,
        facing: spawnFacing,
        pose: "battle_idle",
        cell: { x: fighter.x, y: fighter.y },
        baseScale: FARMER_SCALE,
      };
      this.fighterViews.set(fighter.playerId, view);
      sprite.play(`${characterId}_battle_idle_${spawnFacing}`);
    } else {
      view.characterId = characterId;
    }

    const moved = view.cell.x !== fighter.x || view.cell.y !== fighter.y;
    const facing =
      resolved.facing ?? (moved ? facingToward(view.cell, fighter) : view.facing);
    const pose: FighterPose = resolved.pose;

    view.cell = { x: fighter.x, y: fighter.y };
    view.root.setVisible(!dead);
    if (dead) return;
    view.root.setPosition(c.x, c.y);
    view.root.setDepth(fighter.x + fighter.y);
    view.seatRing.setFillStyle(color, ready ? 0.5 : 0.3);
    view.seatRing.setStrokeStyle(ready ? 3 : 2, ready ? 0xb7d7a8 : color, 0.95);
    view.label.setText(fighterName(fighter));
    view.claim.setVisible(claimed);
    for (let i = 0; i < view.hp.length; i += 1) {
      view.hp[i]!.setVisible(i < fighter.hp);
    }

    this.applyFarmerPose(view, pose, facing);
  }

  private applyFarmerPose(view: FighterView, pose: FighterPose, facing: FarmerDir): void {
    const characterId = view.characterId ?? "farmer";
    const same = view.pose === pose && view.facing === facing;
    view.pose = pose;
    view.facing = facing;

    if (pose === "battle_idle") {
      const sheet = `${characterId}_battle_idle_${facing}`;
      if (!same || view.sprite.texture.key !== sheet) {
        view.sprite.setTexture(sheet, 0);
        view.sprite.play(sheet, true);
      } else if (!view.sprite.anims.isPlaying) {
        view.sprite.play(sheet, true);
      }
      return;
    }

    if (pose === "run") {
      const sheet = `${characterId}_run_${facing}`;
      if (!same || view.sprite.texture.key !== sheet) {
        view.sprite.setTexture(sheet, 0);
        view.sprite.play(sheet, true);
      } else if (!view.sprite.anims.isPlaying) {
        view.sprite.play(sheet, true);
      }
      return;
    }

    if (pose === "attack") {
      const swipe = `${characterId}_swipe_${facing}`;
      if (!same || view.sprite.anims.currentAnim?.key !== swipe) {
        view.sprite.play(swipe, false);
      }
      return;
    }

    view.sprite.stop();
    const key =
      pose === "push"
          ? `${characterId}_push_${facing}`
          : pose === "pushed"
            ? `${characterId}_pushed_${facing}`
            : pose === "hit"
              ? `${characterId}_hit_${facing}`
              : `${characterId}_down_${facing}`;
    if (view.sprite.texture.key !== key) {
      view.sprite.setTexture(key);
    }
  }

  private sortFighters(): void {
    const list = this.layer.fighters?.list;
    if (!list) return;
    list.sort((a, b) => {
      const ay = "y" in a ? Number(a.y) : 0;
      const by = "y" in b ? Number(b.y) : 0;
      return ay - by;
    });
  }

  private clearPlanGhosts(): void {
    for (const ghost of this.planGhosts) ghost.destroy();
    this.planGhosts.length = 0;
    this.hoverGhost?.destroy();
    this.hoverGhost = null;
  }

  private drawPlanGhosts(match: Match, playerId: string): void {
    if (!this.layer.marks || !this.layer.fighters) return;
    const path = previewPlanBeats(match.state.fighters, playerId, match.state.yourPlan);
    if (!path || path.beats.length === 0) return;

    let fromCell = path.origin;
    let from = this.tileCenter(path.origin.x, path.origin.y);
    for (const beat of path.beats) {
      const color = beat.beat === 1 ? BEAT1_COLOR : BEAT2_COLOR;
      const actor = this.tileCenter(beat.actorAt.x, beat.actorAt.y);
      const aim = beat.aimAt ? this.tileCenter(beat.aimAt.x, beat.aimAt.y) : null;

      if (aim) {
        drawDashedArrow(this.layer.marks, from.x, from.y - 8, aim.x, aim.y - 8, color, 0.75);
      }

      const moved = fromCell.x !== beat.actorAt.x || fromCell.y !== beat.actorAt.y;
      if (moved) {
        drawDashedArrow(this.layer.marks, from.x, from.y - 8, actor.x, actor.y - 8, color, 0.95);
      }

      const ghost = this.spawnPlanGhost(
        beat.beat,
        beat.action,
        fromCell,
        beat.actorAt,
        beat.aimAt,
        true,
      );
      if (ghost) this.planGhosts.push(ghost);

      fromCell = beat.actorAt;
      from = actor;
    }
  }

  /** Keep the aim ghost under the cursor after a redraw recreates the tiles. */
  private syncHoverGhost(): void {
    if (!this.planActorCell) return;
    const hits = this.input.hitTestPointer(this.input.activePointer);
    const hovered = hits.find((object) => Boolean(object.getData("action")));
    const action = (hovered?.getData("action") as PlannedAction | undefined) ?? null;
    if (!action || action.type === "pass") {
      this.hoveredAction = null;
      return;
    }
    this.hoveredAction = action;
    this.showHoverGhost(action);
  }

  /** Translucent farmer in the pose of the action under the cursor. */
  private showHoverGhost(action: PlannedAction): void {
    this.hoverGhost?.destroy();
    this.hoverGhost = null;
    const from = this.planActorCell;
    if (!from || action.type === "pass") return;

    const { editingBeat, match } = this.sync.current;
    const queued = editingBeat === 1 ? match.state.yourPlan?.beat1 : match.state.yourPlan?.beat2;
    if (queued && samePlannedAction(queued, action)) return;

    const actorAt = action.type === "move" ? action.to : from;
    const aimAt = action.type === "move" ? null : action.to;
    this.hoverGhost = this.spawnPlanGhost(editingBeat, action, from, actorAt, aimAt, false);
    this.sortFighters();
  }

  private spawnPlanGhost(
    beat: BeatIndex,
    action: PlannedAction,
    from: { x: number; y: number },
    actorAt: { x: number; y: number },
    aimAt: { x: number; y: number } | null,
    withBadge: boolean,
  ): Phaser.GameObjects.Container | null {
    if (!this.layer.fighters) return null;
    const { match, playerId } = this.sync.current;
    const planner = match.state.fighters.find((fighter) => fighter.playerId === playerId);
    const characterId: CharacterId = planner?.characterId ?? "farmer";
    const art = planGhostArt(action, from, actorAt, aimAt, characterId);
    if (!art) return null;

    const color = beat === 1 ? BEAT1_COLOR : BEAT2_COLOR;
    const at = this.tileCenter(actorAt.x, actorAt.y);
    let nudgeX = 0;
    let nudgeY = 0;
    if (action.type !== "move" && aimAt) {
      const aim = this.tileCenter(aimAt.x, aimAt.y);
      const dx = aim.x - at.x;
      const dy = aim.y - at.y;
      const dist = Math.hypot(dx, dy) || 1;
      nudgeX = (dx / dist) * GHOST_NUDGE;
      nudgeY = (dy / dist) * GHOST_NUDGE;
    }

    const root = this.add.container(Math.round(at.x + nudgeX), Math.round(at.y + nudgeY + 1));
    const ring = this.add.ellipse(0, 8, 44, 16, color, 0.3);
    ring.setStrokeStyle(2, color, 0.9);
    const sprite = this.add
      .sprite(0, FARMER_Y, art.key)
      .setScale(FARMER_SCALE)
      .setOrigin(FARMER_ORIGIN.x, FARMER_ORIGIN.y)
      .setAlpha(withBadge ? GHOST_ALPHA : HOVER_GHOST_ALPHA)
      .setTint(ghostTint(color));
    if (art.frame > 0) sprite.setFrame(art.frame);
    root.add([ring, sprite]);

    if (withBadge) {
      const stacked = this.planGhosts.some((ghost) => Math.hypot(ghost.x - root.x, ghost.y - root.y) < 28);
      const badge = this.add
        .text(stacked ? 18 : 0, stacked ? -150 : -132, String(beat), {
          fontFamily: "Georgia, serif",
          fontSize: "15px",
          color: beat === 1 ? "#4ecdc4" : "#d2b8ff",
          backgroundColor: "#120e0bcc",
          padding: { x: 5, y: 2 },
        })
        .setOrigin(0.5, 1);
      root.add(badge);
    }

    this.layer.fighters.add(root);
    return root;
  }

  private addTileTarget(
    action: Extract<PlannedAction, { to: { x: number; y: number } }>,
    color: number,
    alpha: number,
  ): void {
    if (!this.layer.marks || !this.layer.fx) return;
    const c = this.tileCenter(action.to.x, action.to.y);
    fillDiamond(this.layer.marks, c.x, c.y, TILE_W - 8, TILE_H - 4, color, alpha);
    strokeDiamond(this.layer.marks, c.x, c.y, TILE_W - 8, TILE_H - 4, color, 0.95);

    const hw = (TILE_W - 8) / 2;
    const hh = (TILE_H - 4) / 2;
    const hit = this.add
      .polygon(c.x, c.y, [0, -hh, hw, 0, 0, hh, -hw, 0], color, 0.001)
      .setInteractive({ cursor: "url(/cursors/crosshair.png) 16 16, pointer" });
    hit.setData("action", action);
    hit.on("pointerover", () => {
      this.hoveredAction = action;
      this.showHoverGhost(action);
    });
    hit.on("pointerout", () => {
      if (this.hoveredAction && samePlannedAction(this.hoveredAction, action)) {
        this.hoveredAction = null;
        this.hoverGhost?.destroy();
        this.hoverGhost = null;
      }
    });
    this.layer.fx.add(hit);
  }
}

function fillDiamond(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  w: number,
  h: number,
  color: number,
  alpha = 1,
): void {
  const hw = w / 2;
  const hh = h / 2;
  g.fillStyle(color, alpha);
  g.beginPath();
  g.moveTo(cx, cy - hh);
  g.lineTo(cx + hw, cy);
  g.lineTo(cx, cy + hh);
  g.lineTo(cx - hw, cy);
  g.closePath();
  g.fillPath();
}

function strokeDiamond(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  w: number,
  h: number,
  color: number,
  alpha = 1,
): void {
  const hw = w / 2;
  const hh = h / 2;
  g.lineStyle(2, color, alpha);
  g.beginPath();
  g.moveTo(cx, cy - hh);
  g.lineTo(cx + hw, cy);
  g.lineTo(cx, cy + hh);
  g.lineTo(cx - hw, cy);
  g.closePath();
  g.strokePath();
}

function drawDashedArrow(
  g: Phaser.GameObjects.Graphics,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: number,
  alpha: number,
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 8) return;

  const ux = dx / dist;
  const uy = dy / dist;
  const dash = 8;
  const gap = 6;
  let traveled = 0;
  g.lineStyle(2.5, color, alpha);
  while (traveled < dist - 14) {
    const start = traveled;
    const end = Math.min(traveled + dash, dist - 14);
    g.beginPath();
    g.moveTo(x1 + ux * start, y1 + uy * start);
    g.lineTo(x1 + ux * end, y1 + uy * end);
    g.strokePath();
    traveled += dash + gap;
  }

  const tipX = x2 - ux * 4;
  const tipY = y2 - uy * 4;
  const px = -uy;
  const py = ux;
  g.fillStyle(color, alpha);
  g.beginPath();
  g.moveTo(tipX, tipY);
  g.lineTo(tipX - ux * 10 + px * 5, tipY - uy * 10 + py * 5);
  g.lineTo(tipX - ux * 10 - px * 5, tipY - uy * 10 - py * 5);
  g.closePath();
  g.fillPath();
}

function fighterName(fighter: MatchFighter): string {
  if (!fighter.botStyle) return fighter.displayName;
  return `${fighter.displayName} · ${BOT_STYLE_LABELS[fighter.botStyle]}`;
}

function playbackFighters(match: Match, playback: ResolutionPlayback | null): MatchFighter[] {
  if (!playback) return match.state.fighters;
  if (playback.stepIndex <= 0) return playback.log.openingFighters;
  const index = Math.min(playback.stepIndex - 1, playback.log.steps.length - 1);
  const step = playback.log.steps[index];
  return step?.fighters ?? match.state.fighters;
}
