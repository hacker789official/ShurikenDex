import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { applyBestMoves, maxRarityTier, selectBestMoves } = require("../scripts/bestMoves.js");

function damagingMove({
    type = "water",
    moveset = ["water"],
    rarity = 1,
    power = 40,
    timer = 2000,
    split = "special",
    restricted = false,
    multihit,
} = {}) {
    return { type, moveset, rarity, power, timer, split, restricted, multihit };
}

function pokemon(overrides = {}) {
    return {
        id: "testmon",
        type: ["water"],
        bst: { atk: 50, satk: 80 },
        movepool: [],
        moves: { slot1: null, slot2: null, slot3: null, slot4: null },
        ...overrides,
    };
}

test("rarity ceiling matches the game's level thresholds", () => {
    assert.equal(maxRarityTier(1), 1);
    assert.equal(maxRarityTier(19), 2);
    assert.equal(maxRarityTier(30), 3);
    assert.equal(maxRarityTier(100), 3);
});

test("level 1 selects only same-type, tier-1 damaging moves", () => {
    const catalog = {
        waterPulse: damagingMove({ power: 40 }),
        waterWave: damagingMove({ power: 70, rarity: 2 }),
        normalHit: damagingMove({ type: "normal", moveset: ["normal", "all"], power: 100 }),
        waterGrowl: damagingMove({ power: 0 }),
    };

    assert.deepEqual(selectBestMoves(pokemon(), 1, catalog), ["waterPulse"]);
});

test("higher levels choose the best available moves deterministically and only one restricted move", () => {
    const catalog = {
        restrictedBurst: damagingMove({ power: 120, rarity: 3, restricted: true }),
        restrictedBeam: damagingMove({ power: 110, rarity: 3, restricted: true }),
        waterCannon: damagingMove({ power: 100, rarity: 3 }),
        allTackle: damagingMove({ type: "normal", moveset: ["all"], power: 90, rarity: 2 }),
        waterJet: damagingMove({ power: 80, rarity: 1, timer: 1000 }),
        fireBlast: damagingMove({ type: "fire", moveset: ["fire"], power: 150, rarity: 3 }),
    };

    const selected = selectBestMoves(pokemon(), 60, catalog);
    assert.equal(selected.length, 4);
    assert.equal(selected.filter(id => catalog[id].restricted).length, 1);
    assert.ok(selected.includes("waterCannon"));
    assert.ok(selected.includes("allTackle"));
    assert.ok(!selected.includes("fireBlast"));
    assert.deepEqual(selected, selectBestMoves(pokemon(), 60, catalog));
});

test("ranking accounts for STAB and faster attack cadence with stable ID tie-breaks", () => {
    const catalog = {
        zSlow: damagingMove({ power: 60, timer: 2000 }),
        aFast: damagingMove({ power: 40, timer: 1000 }),
        bFastTie: damagingMove({ power: 40, timer: 1000 }),
        neutral: damagingMove({ type: "normal", moveset: ["all"], power: 100, timer: 2000 }),
    };

    assert.deepEqual(selectBestMoves(pokemon(), 20, catalog), ["aFast", "bFastTie", "zSlow", "neutral"]);
});

test("signature moves unlock at level 100 but egg moves are not auto-added", () => {
    const catalog = {
        waterMove: damagingMove({ power: 40 }),
        signatureMove: { type: "water", power: 200, timer: 2000 },
        eggMove: { type: "normal", power: 180, timer: 2000 },
    };
    const specimen = pokemon({ signature: { id: "signatureMove" }, eggMove: catalog.eggMove });

    assert.deepEqual(selectBestMoves(specimen, 99, catalog), ["waterMove"]);
    assert.deepEqual(selectBestMoves(specimen, 100, catalog), ["signatureMove", "waterMove"]);
});

test("applying a moveset fills four slots and preserves existing learned moves", () => {
    const catalog = {
        learned: damagingMove({ power: 20 }),
        stronger: damagingMove({ power: 80 }),
        another: damagingMove({ power: 60 }),
        fourth: damagingMove({ power: 50 }),
        fifth: damagingMove({ power: 40 }),
    };
    const specimen = pokemon({ movepool: ["learned"] });

    const selected = applyBestMoves(specimen, 1, catalog);
    assert.deepEqual(selected, ["stronger", "another", "fourth", "fifth"]);
    assert.equal(specimen.moves.slot1, selected[0]);
    assert.equal(specimen.moves.slot4, selected[3]);
    assert.ok(specimen.movepool.includes("learned"));
    assert.ok(specimen.movepool.includes("stronger"));
});
