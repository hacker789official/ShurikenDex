import { MOVE_CATALOG, SPECIES_CATALOG } from "./combatCatalog.ts";
import type { CombatCreatureSnapshot, CombatMoveSnapshot, CombatTeamSnapshot } from "./vsCombat.ts";

const STAT_KEYS = ["hp", "atk", "def", "satk", "sdef", "spe"] as const;
const TYPE_SET = new Set([
  "normal", "fire", "water", "electric", "grass", "ice", "fighting", "poison",
  "ground", "flying", "psychic", "bug", "rock", "ghost", "dragon", "dark", "steel", "fairy",
]);

type JsonRecord = Record<string, unknown>;

function record(value: unknown, label: string): JsonRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  return value as JsonRecord;
}

function requireBoundedInt(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

function normalizedMoves(value: unknown, speciesId: string): CombatCreatureSnapshot["moves"] {
  if (!Array.isArray(value) || value.length > 4) throw new Error(`Team member ${speciesId} must include at most four equipped moves.`);
  if (value.some((moveId) => typeof moveId !== "string" || moveId.length < 1 || moveId.length > 128)) {
    throw new Error(`Team member ${speciesId} has an invalid equipped move.`);
  }
  const ids = (value as string[]).slice();
  if (!ids.length) {
    // New saves can contain a newly selected starter before its first move is set.
    // Tackle is a canonical global fallback, not a client-provided move definition.
    ids.push("tackle");
  }
  if (new Set(ids).size !== ids.length) throw new Error(`Team member ${speciesId} has duplicate moves.`);
  const normalized = ids.map((id) => {
    const move = MOVE_CATALOG[id];
    if (!move) throw new Error(`Team member ${speciesId} has an unknown move.`);
    if (!TYPE_SET.has(move.type)
        || !["physical", "special", "status"].includes(move.split)
        || !Number.isFinite(move.power) || move.power < 0 || move.power > 1000
        || !Number.isFinite(move.timerMs) || move.timerMs < 1 || move.timerMs > 120_000) {
      throw new Error(`Canonical move metadata is invalid for ${id}.`);
    }
    const effects = Array.isArray(move.effects)
      ? move.effects as unknown as NonNullable<CombatMoveSnapshot["effects"]>
      : undefined;
    return {
      id,
      type: move.type as CombatMoveSnapshot["type"],
      split: move.split as CombatMoveSnapshot["split"],
      power: move.power,
      timerMs: move.timerMs,
      ...(effects?.length ? { effects } : {}),
    };
  }).filter((move) => move.split !== "status" || (move.effects?.length ?? 0) > 0);

  if (normalized.length) return normalized;
  const fallback = MOVE_CATALOG.tackle;
  if (!fallback) throw new Error("Canonical Tackle fallback is missing.");
  return [{
    id: "tackle",
    type: fallback.type as CombatMoveSnapshot["type"],
    split: fallback.split as CombatMoveSnapshot["split"],
    power: fallback.power,
    timerMs: fallback.timerMs,
  }];
}

/**
 * Convert the browser's build choices to immutable combat data. Species types,
 * stat stars, move type/split/power/timer all come from the generated canonical
 * game catalog; submitted combat stats, HP, damage and hidden state are ignored.
 * Level and IVs are bounded build choices because game progression remains in
 * the user's local save rather than a server-authoritative progression store.
 */
export function buildCombatTeamSnapshot(teamId: string, teamDataValue: unknown): CombatTeamSnapshot {
  if (typeof teamId !== "string" || teamId.length < 1 || teamId.length > 128) throw new Error("Invalid team ID.");
  const teamData = record(teamDataValue, "team.team_data");
  if (teamData.game !== "ShurikenDex" || teamData.schemaVersion !== 2 || !Array.isArray(teamData.slots)) {
    throw new Error("Republish this team to use the VS-inspired online rules.");
  }
  if (teamData.slots.length !== 6) throw new Error("A team snapshot must contain six slots.");

  const creatures: CombatCreatureSnapshot[] = [];
  const seenSlots = new Set<number>();
  const slots = teamData.slots.map((value, index) => {
    const slot = record(value, `team slot ${index + 1}`);
    const slotNumber = requireBoundedInt(slot.slot, 1, 6, `team slot ${index + 1}.slot`);
    if (seenSlots.has(slotNumber)) throw new Error("Team slots must be unique.");
    seenSlots.add(slotNumber);
    return slot;
  }).sort((a, b) => Number(a.slot) - Number(b.slot));
  if (slots.length !== 6 || !slots[0] || slots[0].slot !== 1 || typeof slots[0].pokemonId !== "string" || !slots[0].pokemonId) {
    throw new Error("The team has no Pokémon in its required first slot.");
  }
  for (const slot of slots) {
    const slotNumber = Number(slot.slot);
    if (slot.pokemonId === null || slot.pokemonId === undefined || slot.pokemonId === "") continue;
    if (typeof slot.pokemonId !== "string" || slot.pokemonId.length > 100) throw new Error(`Invalid Pokémon in slot ${slotNumber}.`);
    const speciesId = slot.pokemonId;
    const species = SPECIES_CATALOG[speciesId];
    if (!species) throw new Error(`Unknown Pokémon in slot ${slotNumber}.`);
    const level = requireBoundedInt(slot.level, 1, 100, `${speciesId} level`);
    const submittedIvs = record(slot.ivs, `${speciesId} IVs`);
    const ivs = {} as CombatCreatureSnapshot["ivs"];
    for (const stat of STAT_KEYS) ivs[stat] = requireBoundedInt(submittedIvs[stat], 0, 6, `${speciesId} ${stat} IV`);
    const stats: CombatCreatureSnapshot["stats"] = {
      hp: species.stats.hp,
      atk: species.stats.atk,
      def: species.stats.def,
      satk: species.stats.satk,
      sdef: species.stats.sdef,
      spe: species.stats.spe,
    };
    for (const stat of STAT_KEYS) requireBoundedInt(stats[stat], 0, 30, `${speciesId} canonical ${stat} stat`);
    const types = species.types.filter((type): type is CombatCreatureSnapshot["types"][number] => TYPE_SET.has(type));
    if (!types.length || types.length !== species.types.length) throw new Error(`Canonical types are invalid for ${speciesId}.`);
    const moves = normalizedMoves(slot.moves, speciesId);
    creatures.push({
      id: `${speciesId}:${slotNumber}`,
      speciesId,
      level,
      types,
      stats,
      ivs,
      moves,
    });
  }
  if (!creatures.length) throw new Error("The published team has no Pokémon.");
  return { id: teamId, creatures };
}
