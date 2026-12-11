/* Pure Training battle rules shared by the browser and Node regression tests. */
(function (root, factory) {
  "use strict";
  var rules = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = rules;
  if (root) root.TrainingBattleRules = rules;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function nextLivingSlot(hpBySlot, currentSlot, direction) {
    if (!hpBySlot || typeof hpBySlot !== "object") return null;
    var current = Number(String(currentSlot || "slot1").replace("slot", ""));
    if (!Number.isInteger(current) || current < 1 || current > 6) current = 1;
    var step = direction === -1 ? -1 : 1;

    for (var checked = 0; checked < 6; checked += 1) {
      current += step;
      if (current > 6) current = 1;
      if (current < 1) current = 6;
      var slot = "slot" + current;
      if (Number.isFinite(hpBySlot[slot]) && hpBySlot[slot] > 0) return slot;
    }
    return null;
  }

  function shouldAwardTrainingEffects(wavesRemaining) {
    return Number.isFinite(wavesRemaining) && wavesRemaining <= 0;
  }

  function resolveTrainingFoe(wavesRemaining, alreadyResolved) {
    var remaining = Number.isFinite(wavesRemaining) ? Math.max(0, Math.trunc(wavesRemaining)) : 0;
    if (alreadyResolved) {
      return { resolved: false, wavesRemaining: remaining, complete: shouldAwardTrainingEffects(remaining) };
    }
    remaining = Math.max(0, remaining - 1);
    return { resolved: true, wavesRemaining: remaining, complete: shouldAwardTrainingEffects(remaining) };
  }

  return Object.freeze({
    nextLivingSlot: nextLivingSlot,
    shouldAwardTrainingEffects: shouldAwardTrainingEffects,
    resolveTrainingFoe: resolveTrainingFoe,
  });
});
