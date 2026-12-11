import test from "node:test";
import assert from "node:assert/strict";
import { buildCombatTeamSnapshot } from "./combatSnapshots.ts";

const ivs = { hp: 1, atk: 2, def: 3, satk: 4, sdef: 5, spe: 6 };
const team = (overrides = {}) => ({
  schemaVersion: 2,
  game: "ShurikenDex",
  name: "My Team",
  slots: [
    { slot: 1, pokemonId: "pikachu", level: 22, ivs, moves: ["thunderbolt"], ...overrides },
    { slot: 2, pokemonId: null, level: 1, ivs, moves: [] },
    { slot: 3, pokemonId: null, level: 1, ivs, moves: [] },
    { slot: 4, pokemonId: null, level: 1, ivs, moves: [] },
    { slot: 5, pokemonId: null, level: 1, ivs, moves: [] },
    { slot: 6, pokemonId: null, level: 1, ivs, moves: [] },
  ],
});

test("builds combat stats and move rules from canonical server catalog, not submitted stats/HP", () => {
  const snapshot = buildCombatTeamSnapshot("team-uuid", {
    ...team(),
    stats: { hp: 999999, atk: 999999 },
    hp: 999999,
    rngState: 123,
    slots: team().slots.map((slot, index) => index === 0
      ? { ...slot, stats: { hp: 999999, spe: 999999 }, moveDefinitions: [{ id: "thunderbolt", power: 1 }] }
      : slot),
  });
  assert.equal(snapshot.id, "team-uuid");
  assert.equal(snapshot.creatures.length, 1);
  assert.deepEqual(snapshot.creatures[0].types, ["electric"]);
  assert.deepEqual(snapshot.creatures[0].stats, { hp: 1, atk: 2, def: 2, satk: 2, sdef: 2, spe: 3 });
  assert.deepEqual(snapshot.creatures[0].ivs, ivs);
  assert.equal(snapshot.creatures[0].moves[0].id, "thunderbolt");
  assert.equal(snapshot.creatures[0].moves[0].power, 90);
  assert.equal(snapshot.creatures[0].moves[0].timerMs, 2000);
  assert.equal("hp" in snapshot.creatures[0], false);
});

test("fills at most four learned moves from canonical definitions and uses a canonical starter fallback", () => {
  const data = team();
  data.slots[0].moves = [];
  const snapshot = buildCombatTeamSnapshot("team-uuid", data);
  assert.deepEqual(snapshot.creatures[0].moves.map((entry) => entry.id), ["tackle"]);
  assert.equal(snapshot.creatures[0].moves[0].power, 40);
});

test("copies only curated status effects and replaces unsupported status-only move sets", () => {
  const supported = team();
  supported.slots[0].moves = ["thunderWave"];
  const supportedSnapshot = buildCombatTeamSnapshot("team-uuid", supported);
  assert.deepEqual(supportedSnapshot.creatures[0].moves[0].effects, [
    { kind: "status", status: "paralysis", target: "opponent", durationTurns: 3 },
  ]);

  const unsupported = team();
  unsupported.slots[0].moves = ["splash"];
  const unsupportedSnapshot = buildCombatTeamSnapshot("team-uuid", unsupported);
  assert.deepEqual(unsupportedSnapshot.creatures[0].moves.map((move) => move.id), ["tackle"]);
  assert.equal(unsupportedSnapshot.creatures[0].moves[0].power, 40);
});

test("rejects unknown species/move IDs, invalid levels, invalid IVs, and empty teams", () => {
  const unknownSpecies = team(); unknownSpecies.slots[0].pokemonId = "injectedSpecies";
  assert.throws(() => buildCombatTeamSnapshot("team", unknownSpecies), /Unknown Pokémon/);
  const unknownMove = team(); unknownMove.slots[0].moves = ["customMove"];
  assert.throws(() => buildCombatTeamSnapshot("team", unknownMove), /unknown move/);
  const highLevel = team(); highLevel.slots[0].level = 101;
  assert.throws(() => buildCombatTeamSnapshot("team", highLevel), /level/);
  const highIv = team(); highIv.slots[0].ivs.spe = 7;
  assert.throws(() => buildCombatTeamSnapshot("team", highIv), /spe IV/);
  const empty = team(); empty.slots.forEach((slot) => { slot.pokemonId = null; });
  assert.throws(() => buildCombatTeamSnapshot("team", empty), /no Pokémon/);
  const outdated = team(); outdated.schemaVersion = 1;
  assert.throws(() => buildCombatTeamSnapshot("team", outdated), /Republish/);
});
