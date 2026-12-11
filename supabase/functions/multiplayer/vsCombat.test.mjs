import test from "node:test";
import assert from "node:assert/strict";
import {
  VS_RULESET,
  advanceBattle,
  createBattleState,
  createPublicSnapshot,
  deserializeHiddenState,
  serializeHiddenState,
  typeEffectiveness,
} from "./vsCombat.ts";

const stats = (overrides = {}) => ({ hp: 3, atk: 3, def: 3, satk: 3, sdef: 3, spe: 0, ...overrides });
const ivs = (overrides = {}) => ({ hp: 0, atk: 0, def: 0, satk: 0, sdef: 0, spe: 0, ...overrides });
const move = (id, overrides = {}) => ({ id, type: "normal", split: "physical", power: 10, timerMs: 1_000, ...overrides });
const creature = (id, overrides = {}) => ({
  id,
  speciesId: id,
  level: 10,
  types: ["normal"],
  stats: stats(),
  ivs: ivs(),
  moves: [move(`${id}-hit`)],
  ...overrides,
});
const teams = (leftCreatures = [creature("left-mon")], rightCreatures = [creature("right-mon")]) => ({
  left: { id: "left-team", creatures: leftCreatures },
  right: { id: "right-team", creatures: rightCreatures },
});

test("fixed-cadence ruleset ignores Speed, Speed IVs, and move timer metadata", () => {
  const roster = teams(
    [creature("fast", { stats: stats({ spe: 4 }), ivs: ivs({ spe: 6 }), moves: [move("fast-hit", { timerMs: 10_000 })] })],
    [creature("slow", { stats: stats({ spe: 0 }), ivs: ivs({ spe: 0 }), moves: [move("slow-hit", { timerMs: 100 })] })],
  );
  const initial = createBattleState(roster, 17);
  assert.equal(initial.sides.left.timerRemainingMs, 2_000);
  assert.equal(initial.sides.right.timerRemainingMs, 2_000);
  const beforeDeadline = advanceBattle(initial, roster, 1_999);
  assert.deepEqual(beforeDeadline.events.filter((event) => event.type === "move"), []);
  const result = advanceBattle(beforeDeadline.hiddenState, roster, 1);
  assert.equal(result.publicSnapshot.ruleset, "shurikendex-vs-fixed-v1");
  assert.equal(VS_RULESET, "shurikendex-vs-fixed-v1");
  assert.deepEqual(result.events.filter((event) => event.type === "move").map((event) => event.side), ["left", "right"]);
  assert.equal(result.hiddenState.sides.left.timerRemainingMs, 2_000);
  assert.equal(result.hiddenState.sides.right.timerRemainingMs, 2_000);
});

test("both sides rotate moves on the same fixed two-second cadence", () => {
  const roster = teams(
    [creature("cycler", { moves: [move("a", { timerMs: 100 }), move("b", { timerMs: 200 })] })],
    [creature("waiter", { moves: [move("idle", { timerMs: 10_000 })] })],
  );
  let state = createBattleState(roster, 21);
  let result = advanceBattle(state, roster, 2_000);
  assert.deepEqual(result.events.filter((event) => event.type === "move").map((event) => event.moveId), ["a", "idle"]);
  state = result.hiddenState;
  result = advanceBattle(state, roster, 1_999);
  assert.equal(result.events.filter((event) => event.type === "move").length, 0);
  result = advanceBattle(result.hiddenState, roster, 1);
  assert.deepEqual(result.events.filter((event) => event.type === "move").map((event) => event.moveId), ["b", "idle"]);
  assert.equal(result.hiddenState.sides.left.moveSlot, 0);
});

test("project 1.5/0.5 type chart composes weaknesses, resistances, and immunities", () => {
  assert.equal(typeEffectiveness("fire", ["grass"]), 1.5);
  assert.equal(typeEffectiveness("fire", ["fire", "water"]), 0.25);
  assert.equal(typeEffectiveness("electric", ["ground"]), 0);
  assert.equal(typeEffectiveness("normal", ["ghost"]), 0);
  assert.equal(typeEffectiveness("ground", ["flying", "steel"]), 0);
});

test("super-effective hits faint and auto-switch; last faint completes the match", () => {
  const roster = teams(
    [creature("winner", { types: ["fire"], moves: [move("finisher", { type: "fire", power: 1_000, timerMs: 20 })] })],
    [
      creature("first-target", { types: ["grass"], moves: [move("slow", { timerMs: 60_000 })] }),
      creature("last-target", { types: ["grass"], moves: [move("slow2", { timerMs: 60_000 })] }),
    ],
  );
  const result = advanceBattle(createBattleState(roster, 99), roster, 2_000);
  assert.deepEqual(result.events.filter((event) => event.type === "faint").map((event) => event.creatureId), ["first-target"]);
  assert.deepEqual(result.events.filter((event) => event.type === "switch").map((event) => event.creatureId), ["last-target"]);
  assert.equal(result.publicSnapshot.sides.right.activeSlot, 1);
  const decisiveRoster = teams(
    [creature("winner", { types: ["fire"], moves: [move("finisher", { type: "fire", power: 1_000, timerMs: 20 })] })],
    [creature("last-target", { types: ["grass"], moves: [move("slow", { timerMs: 60_000 })] })],
  );
  const decisive = advanceBattle(createBattleState(decisiveRoster, 99), decisiveRoster, 2_000);
  assert.equal(decisive.publicSnapshot.status, "complete");
  assert.equal(decisive.publicSnapshot.winner, "left");
  assert.equal(decisive.events.at(-1).type, "battle_end");
});

test("same server seed reproduces damage/events; different seed produces bounded damage", () => {
  const roster = teams(
    [creature("a", { stats: stats({ atk: 8 }), moves: [move("hit", { power: 30, timerMs: 777 })] })],
    [creature("b", { stats: stats({ def: 1 }), moves: [move("wait", { timerMs: 90_000 })] })],
  );
  const one = advanceBattle(createBattleState(roster, 123456), roster, 2_000);
  const two = advanceBattle(createBattleState(roster, 123456), roster, 2_000);
  const other = advanceBattle(createBattleState(roster, 123457), roster, 2_000);
  assert.deepEqual(one, two);
  const damageFor = (result) => result.events.find((event) => event.type === "move").damage;
  const damage = damageFor(one);
  assert.ok(damage >= 1);
  assert.ok(damage <= Math.floor((30 + 8 * 30 * 1.1 ** 0) * 2 * 1.7));
  assert.notEqual(damage, damageFor(other));
});

test("public state omits PRNG/clock/private state; hidden serialization round-trips", () => {
  const roster = teams();
  const initial = createBattleState(roster, 0xDEADBEEF);
  const publicView = createPublicSnapshot(initial, roster);
  assert.equal(publicView.sides.left.creatures[0].hp, publicView.sides.left.creatures[0].maxHp);
  assert.equal(JSON.stringify(publicView).includes("rngState"), false);
  assert.equal(JSON.stringify(publicView).includes("elapsedMs"), false);
  assert.equal(JSON.stringify(publicView).includes("ivs"), false);
  const serialized = serializeHiddenState(initial, roster);
  assert.deepEqual(deserializeHiddenState(serialized, roster), initial);
  assert.throws(() => deserializeHiddenState("{oops", roster), /malformed/);
});

test("invalid team and persisted state bounds fail closed", () => {
  const roster = teams();
  const initial = createBattleState(roster, 1);
  for (const corrupt of [
    { ...initial, sides: { ...initial.sides, left: { ...initial.sides.left, timerRemainingMs: -1 } } },
    { ...initial, sides: { ...initial.sides, left: { ...initial.sides.left, creatures: [{ ...initial.sides.left.creatures[0], hp: 1e9 }] } } },
    { ...initial, sides: { ...initial.sides, right: { ...initial.sides.right, creatures: [{ ...initial.sides.right.creatures[0], stages: { ...initial.sides.right.creatures[0].stages, spe: 3 } }] } } },
  ]) assert.throws(() => advanceBattle(corrupt, roster, 1), /Invalid VS battle/);
  assert.throws(() => advanceBattle(initial, roster, -1), /elapsedMs/);
  assert.throws(() => advanceBattle(initial, roster, 3_600_001), /elapsedMs/);
  assert.throws(() => createBattleState(teams([creature("bad", { ivs: ivs({ spe: 7 }) })]), 3), /IV spe/);
  assert.throws(() => createBattleState(roster, -1), /uint32/);
});

test("normalized status moves apply bounded status and stage changes", () => {
  const roster = teams(
    [creature("support", { moves: [move("debuff", {
      split: "status",
      power: 0,
      effects: [
        { kind: "status", status: "paralysis", durationTurns: 2 },
        { kind: "stage", stat: "atk", delta: -1 },
        { kind: "stage", stat: "spe", delta: -2 },
      ],
    })] })],
    [creature("target", { moves: [move("wait", { timerMs: 10_000 })] })],
  );
  const result = advanceBattle(createBattleState(roster, 8), roster, 2_000);
  assert.equal(result.publicSnapshot.sides.right.creatures[0].status.kind, "paralysis");
  assert.equal(result.publicSnapshot.sides.right.creatures[0].stages.atk, -1);
  assert.equal(result.publicSnapshot.sides.right.creatures[0].stages.spe, -2);
  assert.equal(result.hiddenState.sides.right.timerRemainingMs, 2_000);
  assert.deepEqual(result.events.map((event) => event.type), ["move", "status", "stage", "stage", "move"]);
});
