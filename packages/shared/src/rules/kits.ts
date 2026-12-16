import {
  ABILITIES,
  DEFAULT_ABILITY_CHARGES,
  type AbilityId,
} from "./abilities.ts";

export const CHARACTER_IDS = ["farmer", "smith"] as const;
export type CharacterId = (typeof CHARACTER_IDS)[number];

export const CHARACTER_LABELS: Record<CharacterId, string> = {
  farmer: "Scythe Duelist",
  smith: "Smith",
};

export interface CharacterKit {
  id: CharacterId;
  label: string;
  /** Shared basics + signature abilities unlocked on the bar. */
  abilities: readonly AbilityId[];
  assetFolder: string;
}

export const CHARACTER_KITS: Record<CharacterId, CharacterKit> = {
  farmer: {
    id: "farmer",
    label: CHARACTER_LABELS.farmer,
    abilities: ["push", "move", "attack", "scythe_hit", "seed_heal"],
    assetFolder: "farmer",
  },
  smith: {
    id: "smith",
    label: CHARACTER_LABELS.smith,
    abilities: ["push", "move", "attack", "hammer_swing", "hot_coal"],
    assetFolder: "smith",
  },
};

export function isCharacterId(value: string): value is CharacterId {
  return (CHARACTER_IDS as readonly string[]).includes(value);
}

export function kitAbilityCharges(characterId: CharacterId): Record<AbilityId, number> {
  const kit = CHARACTER_KITS[characterId];
  const charges = { ...DEFAULT_ABILITY_CHARGES };
  for (const id of Object.keys(charges) as AbilityId[]) {
    charges[id] = kit.abilities.includes(id) ? (ABILITIES[id].matchUses ?? ABILITIES[id].perRoundUses ?? 0) : 0;
  }
  return charges;
}

export function kitHasAbility(characterId: CharacterId, ability: AbilityId): boolean {
  return CHARACTER_KITS[characterId].abilities.includes(ability);
}
