/* Deterministic player move selection for newly acquired or admin-optimized Pokemon.
   This is a type/tier-based rule because the game does not store species learnsets. */
(function (root) {
    const DEFAULT_MOVE_TIMER = 2000;

    function maxRarityTier(level) {
        let tier = 1;
        if (level >= 10) tier++;
        if (level >= 20) tier++;
        if (level >= 30) tier++;
        if (level >= 50) tier++;
        if (level >= 60) tier++;
        return Math.min(tier, 3);
    }

    function getSignatureId(pokemon) {
        if (typeof pokemon.signature === "string") return pokemon.signature;
        return pokemon.signature && typeof pokemon.signature.id === "string"
            ? pokemon.signature.id
            : undefined;
    }

    function scoreMove(pokemon, moveData) {
        const power = Number(moveData.power);
        if (!Number.isFinite(power) || power <= 0) return undefined;

        const timer = Number(moveData.timer);
        const safeTimer = Number.isFinite(timer) && timer > 0 ? timer : DEFAULT_MOVE_TIMER;
        const types = Array.isArray(pokemon.type) ? pokemon.type : [];
        const sameType = types.includes(moveData.type);
        const stab = sameType ? (types.length === 1 ? 1.7 : 1.5) : 1;

        let expectedHits = 1;
        if (Array.isArray(moveData.multihit) && moveData.multihit.length >= 2) {
            const minHits = Number(moveData.multihit[0]);
            const maxHits = Number(moveData.multihit[1]);
            if (Number.isFinite(minHits) && Number.isFinite(maxHits) && maxHits >= minHits) {
                expectedHits = (minHits + maxHits) / 2;
            }
        }

        const stats = pokemon.bst || {};
        const offenseKey = moveData.split === "physical"
            ? "atk"
            : moveData.split === "special" ? "satk" : undefined;
        const offense = offenseKey ? Number(stats[offenseKey]) : undefined;
        const other = offenseKey ? Number(stats[offenseKey === "atk" ? "satk" : "atk"]) : undefined;
        const statFactor = Number.isFinite(offense) && offense > 0 && Number.isFinite(other) && other > 0
            ? 0.9 + 0.1 * (offense / Math.max(offense, other))
            : 1;

        return power * (DEFAULT_MOVE_TIMER / safeTimer) * stab * expectedHits * statFactor;
    }

    function selectBestMoves(pokemon, level, moveCatalog, maxMoves = 4) {
        if (!pokemon || !Array.isArray(pokemon.type) || !moveCatalog) return [];

        const safeLevel = Math.max(1, Math.min(100, Math.floor(Number(level) || 1)));
        const rarityCap = maxRarityTier(safeLevel);
        const known = new Set([
            ...(Array.isArray(pokemon.movepool) ? pokemon.movepool : []),
            ...Object.values(pokemon.moves || {}).filter(Boolean),
        ]);
        const candidates = new Map();

        function addCandidate(id, data, isKnownOrSignature = false) {
            if (!id || !data || candidates.has(id)) return;
            const score = scoreMove(pokemon, data);
            if (score === undefined) return;
            const sameType = pokemon.type.includes(data.type);
            if (safeLevel === 1 && !sameType) return;

            if (!isKnownOrSignature) {
                if (!Number.isInteger(data.rarity) || data.rarity < 1 || data.rarity > rarityCap) return;
                if (!Array.isArray(data.moveset)) return;
                const typeEligible = data.moveset.includes("all")
                    || pokemon.type.some(type => data.moveset.includes(type));
                if (!typeEligible) return;
            }

            candidates.set(id, { id, score, restricted: data.restricted === true });
        }

        for (const id of Object.keys(moveCatalog)) {
            const data = moveCatalog[id];
            const typeEligible = data && Array.isArray(data.moveset)
                && (data.moveset.includes("all") || pokemon.type.some(type => data.moveset.includes(type)));
            if (typeEligible) addCandidate(id, data);
        }

        // Previously learned moves remain available even if the current level is lower.
        for (const id of known) addCandidate(id, moveCatalog[id], true);

        // A species signature is legitimately available at level 100; egg moves are not auto-added.
        if (safeLevel >= 100) {
            const signatureId = getSignatureId(pokemon);
            if (signatureId) addCandidate(signatureId, moveCatalog[signatureId], true);
        }

        const sorted = [...candidates.values()].sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
        const selected = [];
        let restrictedSelected = false;
        const limit = Math.max(0, Math.min(4, Math.floor(Number(maxMoves) || 0)));
        if (limit === 0) return selected;

        for (const candidate of sorted) {
            if (candidate.restricted && restrictedSelected) continue;
            selected.push(candidate.id);
            if (candidate.restricted) restrictedSelected = true;
            if (selected.length >= limit) break;
        }
        return selected;
    }

    function applyBestMoves(pokemon, level, moveCatalog, maxMoves = 4) {
        const selected = selectBestMoves(pokemon, level, moveCatalog, maxMoves);
        const priorPool = Array.isArray(pokemon.movepool) ? pokemon.movepool : [];
        pokemon.movepool = [...new Set([...priorPool, ...selected])];
        pokemon.moves = {
            slot1: selected[0] || null,
            slot2: selected[1] || null,
            slot3: selected[2] || null,
            slot4: selected[3] || null,
        };
        return selected;
    }

    const api = { maxRarityTier, selectBestMoves, applyBestMoves };
    root.PokemonMovePlanner = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
