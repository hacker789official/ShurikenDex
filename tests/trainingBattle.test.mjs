import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import rules from "../scripts/trainingBattleRules.js";

const root = new URL("../", import.meta.url);

 test("a fainted lead selects the next living Training partner", () => {
  assert.equal(rules.nextLivingSlot({ slot2: 420, slot3: 0 }, "slot1", 1), "slot2");
});

test("automatic selection wraps around and skips fainted or empty slots", () => {
  assert.equal(rules.nextLivingSlot({ slot1: 0, slot2: 0, slot6: 120 }, "slot1", -1), "slot6");
  assert.equal(rules.nextLivingSlot({ slot1: 0, slot2: 0 }, "slot1", 1), null);
});

test("Training effects are only eligible after all 30 waves are cleared", () => {
  assert.equal(rules.shouldAwardTrainingEffects(1), false);
  assert.equal(rules.shouldAwardTrainingEffects(0), true);
  assert.equal(rules.shouldAwardTrainingEffects(-1), true);
  assert.equal(rules.shouldAwardTrainingEffects(Number.NaN), false);
});

test("duplicate defeat ticks consume one Training wave and clamp completion at zero", () => {
  const first = rules.resolveTrainingFoe(1, false);
  assert.deepEqual(first, { resolved: true, wavesRemaining: 0, complete: true });
  const duplicate = rules.resolveTrainingFoe(first.wavesRemaining, true);
  assert.deepEqual(duplicate, { resolved: false, wavesRemaining: 0, complete: true });
  assert.equal(rules.resolveTrainingFoe(0, false).wavesRemaining, 0);
});

test("the Training faint path forces only the automatic switch and blocks dead combatants", async () => {
  const teams = await readFile(new URL("scripts/teams.js", root), "utf8");
  const explore = await readFile(new URL("scripts/explore.js", root), "utf8");
  assert.match(teams, /function switchMemberNext\(direction = 1, forced = false\)/);
  assert.match(teams, /switchMember\(nextSlot, forced\)/);
  assert.match(teams, /areas\[saved\.currentArea\]\.id == "training" && !forced/);
  assert.match(explore, /switchMemberNext\(1, true\)/);
  assert.match(explore, /function shouldCombatStop\([\s\S]*?playerHp <= 0/);
  assert.match(explore, /TrainingBattleRules\.shouldAwardTrainingEffects\(currentTrainingWave\)/);
  assert.match(explore, /TrainingBattleRules\.resolveTrainingFoe\(currentTrainingWave, wildDefeatResolved\)/);
  assert.match(explore, /if \(!trainingEffectsGranted\)[\s\S]*?trainingEffectsGranted = true[\s\S]*?applyTrainingEffects\(\)/);
  assert.match(explore, /trainingRunSucceeded\)\s*\{[\s\S]*?Training complete!/);
});
