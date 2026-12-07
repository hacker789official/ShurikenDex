# ShurikenDex multiplayer roadmap

Multiplayer remains experimental and opt-in. Offline play and `gameData` stay separate and available. The live database migration and Edge Function are deployed, and the client now contains a server-backed battle room; release readiness is still blocked on a successful real-user sign-in and two-account end-to-end testing.

## Current state

- Supabase migration `20261207021301` (`shurikendex_server_multiplayer_api`) is applied to project `nkrivafzcvsvwobniqow`; the repository migration filename matches the remote history.
- Edge Function `multiplayer` v4 is active. It verifies bearer tokens inside the handler; public-directory requests are accepted without a user session, including the publishable-key Bearer header used by the browser client.
- Smoke checks: `list_players` returned HTTP 200 both without Authorization and with the publishable-key Bearer header; protected `list_teams` without a session and `list_battles` with an invalid token returned HTTP 401. Auth has email/signup enabled and auto-confirm disabled. Site URL is `https://shurikendex.vercel.app`, and the exact callback `https://shurikendex.vercel.app/` is allowlisted. The Vercel site returns HTTP 200 and serves the battle-room markup and client script; email uses Supabase's default sender (no custom SMTP).
- The client has magic-link request/session restoration, private team snapshot publication, player browsing, challenge inbox/outbox, and an online battle-room panel with HP, turn ownership, revisioned Strike/Brace actions, a five-second foreground poll, and refresh after actions/reconnect.
- Authentication has not yet passed a real inbox/magic-link test; no reachable inbox was used. No second account exists for challenge acceptance, stale-revision, or two-device reconnect verification.
- Online combat is still the small deterministic `minimal-v1` subset: 100 HP each, Strike (20 damage or 10 into a one-use guard), Brace, alternating turns, and no rewards. This is not full PvE combat parity.

## Next feature set, prioritized for release

1. **Close the identity and privacy launch gate.** The stable HTTPS Site URL and exact callback are configured; use a real inbox to verify email delivery/expiry, link callback/session restore, sign-out, and one valid bearer against protected API actions. Then use two separate accounts/devices to test private-by-default profile discovery, team edits, challenge accept/decline, unauthorized access, and stale revisions. Keep profile/team visibility opt-in and avoid making balances public by default.
2. **Complete battle-room resilience.** Add two-account interaction tests, explicit accepted-challenge-to-room navigation, opponent display names, turn timeout/disconnect/forfeit rules, action idempotency keys, cancel/expiry transitions, and privacy-minimizing replay/audit events. Current foreground polling is only a delivery mechanism; the database/RPC remains the authority. Do not add rewards until settlement is exactly-once and tested.
3. **Port combat parity in small, versioned slices.** Define a canonical server-owned creature/stat/move catalog and team validation first. Extract a pure damage/type kernel with explicit battle context and seeded RNG; model move effects declaratively rather than shipping browser closures. Add golden scenario/replay tests against curated offline battles before moving status, abilities/items/weather, switches/faints, and timers into authoritative state. Keep the legacy DOM/global/timer loop out of the trust boundary. Do not call `minimal-v1` ranked or full-combat.
4. **Ship routes and field events as a separate exploration milestone.** Reuse ShurikenDex's existing `areas`/rotation/spawn data as the route catalog, grouping those locations into original regions and progression gates. Add authored route events and encounter modifiers as new ShurikenDex content; persist route clears/event choices offline first and only server-authorize rewards if account-bound progression is later introduced. Treat Myuu only as structural inspiration (region/route → encounter/event → progression gate); do not copy its route tables, names, assets, text, or claim exact mechanics.
5. **Operate safely before broad rollout.** Add per-account/IP rate limits, abuse/block/report controls, backup/restore drills, migration rollback notes, feature flags, CORS/redirect review, and load tests. Never expose the service-role key in the client.

## Route and event concept

The current game already has a large setting/encounter catalog: wild areas have rotation, level, biome background, and common/uncommon/rare spawn buckets; dungeons use progression unlock conditions. The next route layer should be a navigation and event overlay around this data, not a replacement. Each route should point to an existing `areaId`, have clear recommended levels and unlock requirements, select only from that area's existing spawn buckets, and reference a separately versioned event pool. See [Routes and field events design](ROUTES_AND_EVENTS_DESIGN.md) for the proposed schema, examples, persistence boundaries, and delivery phases.

## Release gate

Do not call multiplayer public, ranked, or production-ready until a valid email session and two-device test confirm authentication, opt-in privacy, invitations, room recovery, server-only outcomes, stale-action rejection, and exactly-once settlement on a deployed HTTPS host. Until those checks pass, retain offline play as the default and disclose the `minimal-v1` combat limit.
