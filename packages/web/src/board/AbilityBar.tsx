import {
  ABILITIES,
  ABILITY_CATEGORY_COLORS,
  ABILITY_CATEGORY_LABELS,
  CHARACTER_KITS,
  CHARACTER_LABELS,
  STARTING_HP,
  type AbilityCategory,
  type AbilityId,
  type BeatIndex,
  type CharacterId,
  type MatchFighter,
  type PlannedAction,
} from "@rune-wars/shared";
import type { CSSProperties } from "react";
import type { AbilityIntent } from "./MatchBoard.tsx";

export interface AbilitySlot {
  id: string;
  hotkey: string;
  category: AbilityCategory;
  intent: AbilityIntent | "locked";
  abilityId: AbilityId | null;
  label: string;
  detail: string;
  description: string;
  zoneLabel: string;
  /** One south-facing character frame. Null leaves the slot unlabeled by a sprite. */
  icon: string | null;
  /** Horizontal frames in `icon`, when it is a strip. Each frame is square. */
  iconFrames?: number;
}

const HOTKEYS = ["Q", "W", "E", "R", "A", "S", "D", "F"] as const;
const RUN_FRAMES: Record<CharacterId, number> = { farmer: 6, smith: 9 };

function iconFor(abilityId: AbilityId, folder: string, characterId: CharacterId): {
  icon: string | null;
  iconFrames?: number;
} {
  switch (abilityId) {
    case "push":
      return { icon: `/characters/${folder}/push_south.png` };
    case "move":
      return {
        icon: `/characters/${folder}/run_south.png`,
        iconFrames: RUN_FRAMES[characterId],
      };
    case "attack":
      return { icon: `/characters/${folder}/attack_south.png` };
    case "scythe_hit":
    case "hammer_swing":
      return { icon: `/characters/${folder}/attack_alt_south.png` };
    case "seed_heal":
    case "hot_coal":
      return { icon: null };
    default:
      return { icon: null };
  }
}

export function abilitySlotsFor(characterId: CharacterId = "farmer"): AbilitySlot[] {
  const kit = CHARACTER_KITS[characterId];
  const folder = kit.assetFolder;
  const unlocked = kit.abilities;
  const slots: AbilitySlot[] = [];

  for (let i = 0; i < HOTKEYS.length; i += 1) {
    const hotkey = HOTKEYS[i]!;
    const abilityId = unlocked[i];
    if (!abilityId) {
      slots.push({
        id: `locked-${hotkey.toLowerCase()}`,
        hotkey,
        category: "special",
        intent: "locked",
        abilityId: null,
        label: "Locked",
        detail: "—",
        description: "This ability slot is locked.",
        zoneLabel: "—",
        icon: null,
      });
      continue;
    }

    const def = ABILITIES[abilityId];
    const art = iconFor(abilityId, folder, characterId);
    slots.push({
      id: abilityId,
      hotkey,
      category: def.category,
      intent: abilityId,
      abilityId,
      label: ABILITY_CATEGORY_LABELS[def.category],
      detail: def.name,
      description: def.description,
      zoneLabel: def.zoneLabel,
      icon: art.icon,
      iconFrames: art.iconFrames,
    });
  }

  return slots;
}

interface AbilityBarProps {
  you: MatchFighter | null;
  intent: AbilityIntent;
  editingBeat: BeatIndex;
  beat1: PlannedAction | null;
  beat2: PlannedAction | null;
  planning: boolean;
  pending: boolean;
  available: Partial<Record<Exclude<AbilityIntent, null>, boolean>>;
  countdown: string;
  onSelect: (intent: AbilityIntent) => void;
  onSelectBeat: (beat: BeatIndex) => void;
  onPass: () => void;
  onClear: () => void;
  onLockIn: () => void;
}

export function AbilityBar({
  you,
  intent,
  editingBeat,
  beat1,
  beat2,
  planning,
  pending,
  available,
  countdown,
  onSelect,
  onSelectBeat,
  onPass,
  onClear,
  onLockIn,
}: AbilityBarProps) {
  const characterId: CharacterId = you?.characterId ?? "farmer";
  const slots = abilitySlotsFor(characterId);
  const folder = CHARACTER_KITS[characterId].assetFolder;

  return (
    <div className="ability-hud pixel-ui" data-testid="ability-bar">
      <div className="ability-portrait">
        <div className="ability-portrait-art" aria-hidden="true">
          <img className="pixel-art ability-portrait-frame" src="/ui/tile_0065.png" alt="" />
          <span className="ability-portrait-window">
            <img
              className="pixel-art"
              src={`/characters/${folder}/portrait.png`}
              alt={CHARACTER_LABELS[characterId]}
            />
          </span>
        </div>
        <div className="ability-hp" aria-label={`${you?.hp ?? 0} HP`}>
          {Array.from({ length: STARTING_HP }, (_, index) => (
            <img
              key={index}
              className={`pixel-art ability-hp-pip${index < (you?.hp ?? 0) ? " is-full" : ""}`}
              src={index < (you?.hp ?? 0) ? "/ui/tile_0044.png" : "/ui/tile_0042.png"}
              alt=""
            />
          ))}
        </div>
        <strong>{you?.displayName ?? "Fighter"}</strong>
      </div>

      <div className="ability-bar-wrap">
        <div className="ability-bar" role="toolbar" aria-label="Abilities">
          {slots.map((slot) => {
            const canUse =
              slot.intent !== "locked" && Boolean(available[slot.intent as Exclude<AbilityIntent, null>]);
            const active = slot.intent !== "locked" && intent === slot.intent;
            const disabled = !planning || pending || !canUse || slot.intent === "locked";
            const uses = usesLabel(you, slot, beat1, beat2);
            const color = ABILITY_CATEGORY_COLORS[slot.category];
            return (
              <button
                key={slot.id}
                type="button"
                className={`ability-slot${active ? " ability-slot-active" : ""}${slot.intent === "locked" ? " ability-slot-empty" : ""}`}
                disabled={disabled}
                data-category={slot.category}
                style={{ "--ability-color": color } as CSSProperties}
                aria-label={slot.detail}
                onClick={() => {
                  if (slot.intent !== "locked") onSelect(slot.intent);
                }}
              >
                <AbilityGlyph
                  icon={slot.icon}
                  frames={slot.iconFrames ?? 1}
                  seed={slot.intent === "seed_heal"}
                  coal={slot.intent === "hot_coal"}
                />
                <kbd>{slot.hotkey}</kbd>
                {uses ? <em className="ability-uses">{uses}</em> : null}
                <span className="ability-tooltip" role="tooltip">
                  <strong>{slot.detail}</strong>
                  <span className="ability-tooltip-zone">{slot.zoneLabel}</span>
                  <span>{slot.description}</span>
                </span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="ability-slot ability-slot-pass"
          disabled={!planning || pending}
          onClick={onPass}
          data-testid="ability-pass"
        >
          <AbilityGlyph icon={null} />
          <kbd>`</kbd>
          <strong>Pass</strong>
          <span>Skip</span>
        </button>
      </div>

      <div className="ability-queue">
        <button
          type="button"
          className={`ability-beat ability-beat-1${editingBeat === 1 ? " is-active" : ""}`}
          disabled={!planning || pending}
          onClick={() => onSelectBeat(1)}
        >
          <span>Beat 1</span>
          <strong>{shortAction(beat1)}</strong>
        </button>
        <button
          type="button"
          className={`ability-beat ability-beat-2${editingBeat === 2 ? " is-active" : ""}`}
          disabled={!planning || pending}
          onClick={() => onSelectBeat(2)}
        >
          <span>Beat 2</span>
          <strong>{shortAction(beat2)}</strong>
        </button>
        <button
          type="button"
          className="ghost ability-clear"
          disabled={!planning || pending || !(editingBeat === 1 ? beat1 : beat2)}
          onClick={onClear}
        >
          Clear
        </button>
      </div>

      <div className="ability-confirm">
        <div className="ability-timer" data-testid="planning-countdown">
          {countdown}
        </div>
        <button
          type="button"
          className="ability-lock"
          data-testid="lock-in"
          disabled={!planning || pending}
          onClick={onLockIn}
        >
          Lock in
        </button>
      </div>
    </div>
  );
}

function AbilityGlyph({
  icon,
  frames = 1,
  seed = false,
  coal = false,
}: {
  icon: string | null;
  frames?: number;
  seed?: boolean;
  coal?: boolean;
}) {
  const glyphClass = seed ? " ability-slot-icon-seed" : coal ? " ability-slot-icon-coal" : "";
  return (
    <span
      className={`ability-slot-icon${glyphClass}`}
      style={{ "--icon-frames": frames } as CSSProperties}
      aria-hidden="true"
    >
      {icon ? <img className="pixel-art" src={icon} alt="" /> : null}
    </span>
  );
}

/** Remaining charges after beat queue reservations (clearing a beat restores them). */
function usesLabel(
  you: MatchFighter | null,
  slot: AbilitySlot,
  beat1: PlannedAction | null,
  beat2: PlannedAction | null,
): string | null {
  if (!slot.abilityId || !you) return null;
  const def = ABILITIES[slot.abilityId];
  let remaining = you.abilityCharges?.[slot.abilityId] ?? 0;
  if (beat1?.type === slot.abilityId) remaining -= 1;
  if (beat2?.type === slot.abilityId) remaining -= 1;
  remaining = Math.max(0, remaining);
  if (def.perRoundUses != null) return `${remaining}/${def.perRoundUses}`;
  if (def.matchUses != null) return String(remaining);
  return null;
}

function shortAction(action: PlannedAction | null): string {
  if (!action) return "Empty";
  if (action.type === "pass") return "Pass";
  if (action.type === "push") return "Push";
  if (action.type === "move") return "Move";
  if (action.type === "scythe_hit") return "Scythe";
  if (action.type === "seed_heal") return "Seed";
  if (action.type === "hammer_swing") return "Hammer";
  if (action.type === "hot_coal") return "Coal";
  return "Attack";
}

/** Hotkey slots for the active kit (defaults to farmer). */
export const ABILITY_HOTKEYS = abilitySlotsFor("farmer");
