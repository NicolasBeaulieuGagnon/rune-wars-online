/** Concrete ability ids that can appear on the spell bar / in plans. */
export const ABILITY_IDS = [
  "push",
  "move",
  "attack",
  "scythe_hit",
  "seed_heal",
  "hammer_swing",
  "hot_coal",
] as const;

export type AbilityId = (typeof ABILITY_IDS)[number];

export type AbilityCategoryId =
  | "disruption"
  | "movement"
  | "enhancer"
  | "damage"
  | "special";

export type AbilityZone =
  | "orthogonal-1"
  | "manhattan-2";

export interface AbilityDefinition {
  id: AbilityId;
  name: string;
  category: AbilityCategoryId;
  /** Short tooltip body. */
  description: string;
  /** Human-readable zone label for tooltips. */
  zoneLabel: string;
  zone: AbilityZone;
  /** Match-long charges. Null when the ability uses a per-round cap only. */
  matchUses: number | null;
  /** Max uses allowed across both beats of one round. Null = no per-round cap. */
  perRoundUses: number | null;
}

export const ABILITY_CATEGORY_COLORS: Record<AbilityCategoryId, string> = {
  disruption: "#7cb86a",
  movement: "#6a9fe0",
  enhancer: "#d4a84b",
  damage: "#e36a32",
  special: "#9b7bd4",
};

export const ABILITIES: Record<AbilityId, AbilityDefinition> = {
  push: {
    id: "push",
    name: "Push",
    category: "disruption",
    description: "Shove an adjacent foe one tile away. Targets on the Crown take 1 damage.",
    zoneLabel: "Orthogonal adjacent",
    zone: "orthogonal-1",
    matchUses: 20,
    perRoundUses: null,
  },
  move: {
    id: "move",
    name: "Move",
    category: "movement",
    description: "Step one orthogonal tile. Colliding into the same tile cancels the move.",
    zoneLabel: "Orthogonal adjacent",
    zone: "orthogonal-1",
    matchUses: 20,
    perRoundUses: null,
  },
  attack: {
    id: "attack",
    name: "Attack",
    category: "damage",
    description: "Strike an orthogonally adjacent foe for 1 damage.",
    zoneLabel: "Orthogonal adjacent",
    zone: "orthogonal-1",
    matchUses: 20,
    perRoundUses: null,
  },
  scythe_hit: {
    id: "scythe_hit",
    name: "Scythe Hit",
    category: "damage",
    description: "Sweep with the scythe for 1 damage. Longer reach than a basic Attack.",
    zoneLabel: "Diamond range 2",
    zone: "manhattan-2",
    matchUses: null,
    perRoundUses: 2,
  },
  seed_heal: {
    id: "seed_heal",
    name: "Seed Heal",
    category: "enhancer",
    description:
      "Plant a seed. Anyone who walks over it consumes the seed and heals 1 HP.",
    zoneLabel: "Range 2 orthogonal, or diagonal adjacent",
    zone: "manhattan-2",
    matchUses: null,
    perRoundUses: 2,
  },
  hammer_swing: {
    id: "hammer_swing",
    name: "Hammer Swing",
    category: "damage",
    description: "Smash an adjacent foe for 1 damage and shove them one tile away.",
    zoneLabel: "Orthogonal adjacent",
    zone: "orthogonal-1",
    matchUses: null,
    perRoundUses: 2,
  },
  hot_coal: {
    id: "hot_coal",
    name: "Hot Coal",
    category: "special",
    description:
      "Drop hot coal on a tile for 3 turns. Anyone ending their turn on it takes 1 damage.",
    zoneLabel: "Diamond range 2",
    zone: "manhattan-2",
    matchUses: null,
    perRoundUses: 2,
  },
};

export const DEFAULT_ABILITY_CHARGES: Record<AbilityId, number> = {
  push: 20,
  move: 20,
  attack: 20,
  scythe_hit: 2,
  seed_heal: 2,
  hammer_swing: 2,
  hot_coal: 2,
};

export const HOT_COAL_TURNS = 3;

export function isAbilityId(value: string): value is AbilityId {
  return (ABILITY_IDS as readonly string[]).includes(value);
}
