# ShurikenDex multiplayer roadmap

The current online work is an early, opt-in foundation—not a finished production multiplayer mode. Offline play and the `gameData` local save remain separate and available.

## Already implemented in this repository

- Supabase magic-link login, session restoration and sign-out in the existing static client.
- Versioned, minimal snapshots of a selected six-slot preview team; no full offline save upload.
- Public-player browsing, challenge inbox/outbox, challenge creation and response UI through one authenticated Edge Function.
- An additive migration that moves team mutation behind the server, creates challenge/battle lifecycle procedures, keeps hidden battle state server-only, and supports a tiny deterministic `minimal-v1` combat ruleset.
- Input validation tests and repository syntax/asset checks.

The new migration and Edge Function are not deployed or verified against two accounts. The client has no battle-room UI. The combat subset intentionally does not reproduce the game's existing move, status, item, ability, randomness, or progression rules.

## Recommended next work, in priority order

1. **Close the launch gap:** apply the migration to a reviewed environment; deploy the function with its in-function JWT checks intact; configure Supabase Site URL, Redirect URLs and email delivery; test sign-up, expiry, sign-out, private-by-default discovery, team edits, challenge accept/decline, stale revisions and unauthorized requests from two separate accounts.
2. **Finish privacy/profile controls:** add handle/display-name editing, explicit private/public profile choice, public-team opt-in, balance visibility controls, block/report actions, deletion/export policy and data-retention documentation. Keep profile data private unless the player opts in.
3. **Build the online match UI:** show accepted matches, current player/turn, server revision, allowed actions, results and reconnect status. Refresh safely after reload; use bounded polling first and realtime subscriptions only as a delivery optimization, never as authority.
4. **Make match completion robust:** add action idempotency keys, turn deadlines, disconnect/forfeit/draw policy, cancel/expiry transitions, replay/audit events with privacy-minimizing retention, and exactly-once reward settlement only after the result is finalized.
5. **Define fair team rules:** publish a versioned canonical species/move catalog on the server; validate legal team composition and allowed moves; decide whether local-save ownership/progression is relevant. Current local saves cannot prove account-bound ownership, so do not imply they can.
6. **Plan combat parity deliberately:** port only explicitly selected game rules into a pure deterministic server module, version the ruleset, specify seeded randomness and effect ordering, and add golden/replay tests against curated scenarios. Keep the legacy DOM-driven PvE loop out of the trust boundary.
7. **Operate safely:** add per-account/IP rate limits, duplicate/harassment prevention, moderation tooling, abuse alerts, backup/restore drills, migration rollback notes, load tests, CORS/redirect review and a staged feature flag. Never put the service-role key in the browser.

## Release gate

Do not label multiplayer live or ranked until a two-device test confirms authentication, privacy, invitation flow, reconnects, server-only outcomes and exactly-once settlement on a deployed HTTPS host. Until then, present the integration as experimental and preserve offline play as the default.