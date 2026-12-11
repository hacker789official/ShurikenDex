# ShurikenDex multiplayer roadmap

Multiplayer is opt-in and experimental. Offline play and `gameData` remain local and available. The social layer and automatic VS battle backend are deployed, but two-account end-to-end validation remains outstanding.

## Current state

- Production Supabase project: `nkrivafzcvsvwobniqow`.
- The local migration list matches production through the social migration `20261210081950` and fixed-cadence battle migration `20261210082025`.
- Edge Function `multiplayer` version 6 is active. It verifies bearer tokens inside the handler; public `list_players` is the only anonymous action.
- Production smoke tests returned HTTP 200 for the public player directory and HTTP 401 for a protected request without a user session.
- The Online panel supports magic-link sign-in, opt-in public profiles and presence, team snapshots, challenges, friend requests, and private messages between accepted friends.
- VS rooms simulate automatic moves every 2,000 ms of elapsed battle time when a participant requests a room refresh; there is no always-on server tick. Each request processes at most one hour, and later requests catch up remaining time. Speed does not set move cadence. Server-owned snapshots, hidden state, and revision-checked RPCs control outcomes.
- The versioned `shurikendex-vs-fixed-v1` engine covers a documented subset of the exploration rules. It is casual and unranked, provides no rewards, and does not verify client-selected levels or IVs against offline progression.
- The `tests/e2e/online-presence.spec.mjs` test is checked in. It was not run during release validation because Docker and Podman are unavailable in the environment. Two-account challenge, DM, battle, and reconnect flows therefore still need an end-to-end run.

## Next work

1. **Run two-account production-shaped tests.** Use a disposable local Supabase stack and two browser contexts to verify sign-in, profile privacy, presence expiry, friend requests, DM pagination, team publication, challenge acceptance/decline, fixed-cadence battle progression, stale revisions, disconnect/reconnect, and authorization boundaries. Never run test cleanup against production.
2. **Harden social operations.** Add rate limits, block/report controls, abuse handling, retention and deletion policy, and operational monitoring. Keep all social tables inaccessible to browser roles.
3. **Expand combat only in versioned slices.** Add golden scenarios against curated offline battles before implementing abilities, items, weather, fields, and remaining move effects. Preserve the current server-owned catalog and state boundary.
4. **Keep rewards out until settlement is safe.** Account-bound progression, ranked results, or prizes need server-authoritative progression, exactly-once settlement, replay protection, and explicit product rules.
5. **Build routes and field events separately.** Reuse ShurikenDex's existing area, rotation, and spawn data as an original route catalog. Treat Myuu only as structural inspiration; do not copy its route tables, names, assets, text, or claim exact mechanics.

## Release policy

Keep the online layer opt-in and label battles casual while levels and IVs are client-selected and full two-account validation is pending. Do not call battles ranked or full-combat, and do not grant rewards until server-authoritative progression and settlement have been implemented and tested. Offline play stays the default and must not depend on Supabase availability.

See [Routes and field events design](ROUTES_AND_EVENTS_DESIGN.md) for the separate exploration milestone.
