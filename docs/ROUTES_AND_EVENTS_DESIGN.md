# ShurikenDex routes and field events

## Goal

Make exploration feel like a journey through a connected world: choose a region, travel a route, encounter creatures from the route's existing table, discover a field event, and unlock the next path through progression. This is a design proposal for a distinct ShurikenDex system, not a claim that it reproduces another game's mechanics.

Myuu is a high-level reference for the broad organization of regions/routes, route-specific encounters/events, and progression gates. Do not copy its route records, item/encounter tables, event text, assets, or names. Create ShurikenDex-specific content and use the project's existing area and encounter data as its source of truth.

## Reuse what exists

`scripts/areasDictionary.js` already defines dozens of original ShurikenDex locations in `areas`, wild-area rotations, level bands, biome backgrounds, common/uncommon/rare spawns, drops, and dungeons with progression unlock requirements. The route layer should reference those records by stable `areaId` and must not duplicate or silently rebalance their encounter tables.

Initial region groupings can be authored from the existing setting families (forest, coast, city, mountain, cave, and special dungeons) after a content pass; a route can link to one or more existing areas and have a clear progression order. Existing level-1/2/3/4/5 area bands can inform recommended levels, but should not be treated as account-proof or server-verified progression.

## Proposed data model

```js
{
  id: "verdant-trail",
  regionId: "greenreach",
  title: "Verdant Trail",
  areaIds: ["verdantForest"],
  recommendedLevel: { min: 1, max: 20 },
  unlock: { kind: "starter-complete" },
  eventPool: ["lost-marker", "ranger-signal"],
  eventRate: 0.22,
  routeVersion: 1
}
```

```js
{
  id: "lost-marker",
  title: "A Weathered Marker",
  routeIds: ["verdant-trail"],
  kind: "choice",
  oncePerClear: true,
  choices: ["study", "leave"],
  outcomeKey: "route.marker-study",
  rewardPolicy: "none",
  eventVersion: 1
}
```

These are conceptual records only. The shipped version should use a declarative schema with strict validators and stable IDs; do not store executable functions in event records. Any rewards must call existing game award APIs and must be idempotent. Until save validation and progression rules are audited, the first release should use non-economy outcomes (lore, route flags, visual variants, or alternate paths) rather than direct currency/item grants.

## Encounter and event loop

1. The player opens a region map and sees unlocked routes, recommended levels, current route rotation, and clear status.
2. Selecting a route points exploration at its existing area record. Common/uncommon/rare weighting remains owned by existing area data; route weather or event modifiers may adjust a documented weight only after balance review.
3. A route run progresses through a small number of stops. At a stop, the game can show a wild encounter drawn from the referenced area's current spawn buckets, a route event, or a safe rest/exit. These should be new route-layer moments, not replacements for existing PvE combat.
4. Event choices are explicit and replay-safe. Route completion records a versioned clear flag and unlocks the next eligible path; the game should explain what changed.
5. Dungeons, gyms, and quest-like milestones remain explicit gates. A route's unlock record must point to stable progression IDs rather than embed opaque functions in shareable/server data.

## Original ShurikenDex event directions

- **Trail marker:** a player finds an old route sign and can map a shortcut or leave it alone. Early iteration: reveal a path or add local route progress only; no unearned rewards.
- **Ranger signal:** follow a harmless beacon for an optional extra encounter or ignore it and continue. Use the selected area's existing encounter set.
- **Weathered cache:** inspect a weatherproof field case for a short lore entry or route note. Add item rewards only after save-version and duplicate-claim behavior are specified.
- **Resonance gate:** a puzzle-like environmental obstacle checks an already-earned local story flag before opening a side path; never trust a client-submitted flag for online prizes.

Names and mechanics above are original working concepts, not borrowed Myuu event content. They are candidates for later content review, not implemented features.

## Persistence and security boundaries

- Keep the first implementation offline-compatible. Route selections, event choices, and clear flags can live under a versioned `saved.routeProgress` object once import/export, migration, and unknown-key preservation behavior are tested.
- Do not sync the whole `gameData` save to Supabase. Existing auth team snapshots remain separate and minimal.
- A browser-held clear flag can improve offline play but cannot prove account-bound progression. If future routes grant online currency, rare items, ranked eligibility, or competitive advantages, move unlock checks, encounter/event rolls, and reward settlement to server-owned state with deterministic seeds and idempotency keys.
- Preserve the existing area unlock behavior until new route records are tested against all current saves; do not accidentally make gated dungeons accessible.

## Delivery phases

1. **Catalog audit:** map existing `areas` into proposed regions and list gate IDs, area rotations, current spawn buckets, and unlock closures; resolve missing or contradictory progression references.
2. **Read-only route map:** add region/route selection and recommended-level display without changing encounters or saves.
3. **Local field events:** add a small set of original events with no economy rewards, versioned local persistence, import/export compatibility, and deterministic tests.
4. **Balanced encounter modifiers:** add explicitly versioned route weather/rarity modifiers and compare them with the baseline spawn rates.
5. **Online progression (optional):** only after auth/privacy launch gates and canonical server combat/progression rules are ready, add server-authoritative route runs and exactly-once rewards.

## References

- Myuu official overview: <https://myuu.xyz/>
- Community command/feature guide (unofficial): <https://zelda.zone/guides/myuu-guide-command-list-bot/>
- Community route reference (unofficial): <https://myuu-discordbot.fandom.com/wiki/Kanto_Routes>

These references inform only the high-level route/event progression pattern. ShurikenDex should not reproduce their detailed data or assets.
