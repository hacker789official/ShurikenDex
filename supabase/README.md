# Supabase multiplayer backend

The versioned migrations create player profiles, teams, challenge records, hidden battle state, presence, friendships, private messages, and wallet tables retained for future use. The `multiplayer` Edge Function serves the browser client. Currency is in-game value only; it is not money or a cash-equivalent.

## Migration and deployment status

The production project is `nkrivafzcvsvwobniqow`. The local migration history matches production through these versions:

- `20261206181237` — core tables.
- `20261206181541` — foreign-key indexes.
- `20261207021301` — server multiplayer API.
- `20261207131753` — player presence.
- `20261208103736` — challenge snapshots.
- `20261210081950` — friend requests, friendships, and direct messages.
- `20261210082025` — hidden VS state and automatic fixed-cadence battles.

The production `multiplayer` Edge Function is active at version 6. It is deployed with gateway `verify_jwt=false` because `list_players` is public. Protected actions verify a user token in the handler. Production smoke checks returned HTTP 200 for the public directory and HTTP 401 for a protected route without a user session. Do not remove the handler's Supabase Auth verification.

Use `npx --yes supabase@latest functions deploy multiplayer --use-api --no-verify-jwt --remote=nkrivafzcvsvwobniqow` to deploy the function after review and tests. Use `npx --yes supabase@latest migration list --remote=nkrivafzcvsvwobniqow` to compare checked-in migration versions with production. Do not run `db push` against production unless the migration list and intended SQL changes have been reviewed. Never run `supabase db reset` against a project with data unless a reset is explicitly intended and separately confirmed.

## Access and security model

Protected `multiplayer` actions require `Authorization: Bearer <Supabase access token>`. The handler verifies the token with Supabase Auth, derives the acting player ID from the verified user, and uses a service-role client only inside the Edge Function. `list_players` is the sole public action and permits either no Bearer token or the browser client's publishable-key Bearer header. Invalid tokens are ignored only for `list_players`. The service-role key must remain private.

The public directory exposes opted-in profile fields including `bio` and `avatar_url`. Balance fields appear only when the player enables `show_balances`, which defaults to false. Public profiles remain listed after going offline, but a last-seen timestamp older than 30 days is suppressed.

Social, challenge, and battle tables have RLS enabled and are not directly writable by browser roles. Authenticated users can read only participant-scoped challenge and battle projections. Social RPCs, challenge transitions, and automatic battle advancement are service-role-only. The browser does not receive unrestricted hidden battle state or opposing team snapshots.

## Edge Function actions

Send JSON POST requests to `/functions/v1/multiplayer` with an `action` field. Social list requests are cursor-paginated and capped at 50. The server validates inputs, bounds message text at 1,000 Unicode characters, and returns generic errors for database failures.

| Action | Required fields | Behavior |
| --- | --- | --- |
| `list_players` | optional `query`, `limit` | Lists opted-in public profiles with `bio` and `avatar_url`; balance fields appear only when `show_balances` is enabled. |
| `get_profile_visibility` | none | Returns the verified player's profile visibility. |
| `set_profile_visibility` | `visibility: "public" | "private"` | Changes the verified player's discoverability; profiles default to private. |
| `presence_heartbeat` | `session_id` UUID | Renews the current browser tab's 60-second presence lease. |
| `presence_leave` | `session_id` UUID | Expires this tab's lease. |
| `search_players` | `query`, optional `limit`, `cursor` | Searches discoverable players with validated paging. |
| `list_friends` | optional `limit`, `cursor` | Lists accepted friends. |
| `list_friend_requests` | `direction: "inbox" | "outbox"`, optional `limit`, `cursor` | Lists incoming or outgoing requests. |
| `send_friend_request` | `player_id` | Sends a friend request. |
| `respond_friend_request` | `request_id`, `decision: "accept" | "decline"` | Responds to an incoming request. |
| `remove_friend` | `player_id` | Removes the friendship and pending requests between the pair. |
| `send_message` | `recipient_id`, `text` | Sends a private message to an accepted friend. |
| `list_messages` | `player_id`, optional `limit`, `cursor` | Returns a page of direct messages, newest first. |
| `publish_team` | `team: { slot, name, format, visibility, team_data, expected_revision? }` | Creates or optimistically updates an owned preview-team snapshot. |
| `list_teams` | none | Lists the verified player's team IDs and revisions, not team snapshots. |
| `challenge` | `opponent_id`, `team_id` | Challenges a distinct discoverable player using an owned team snapshot. |
| `list_challenges` | optional `limit`, `status` | Lists only challenges where the verified player is a participant. |
| `respond_challenge` | `challenge_id`, `decision: "accept" | "decline"`, `team_id` when accepting | Only the challenged player can respond; acceptance creates the match atomically. |
| `list_battles` | optional `limit` | Lists the participant's narrow battle projection and advances combat to server time. |
| `advance_battle` | `battle_id`, optional `expected_revision` | Advances one room to server time; stale revisions are rejected. |

`publish_team` sends six preview slots as bounded opaque `team_data`; it never sends `gameData`, inventory, currency, progression, full creature records, or active local battle state. Team visibility defaults to private.

## Social behavior

The friend-request, friendship, and direct-message tables are RLS-protected. All mutations go through service-role-only RPCs after the Edge Function derives the actor from the verified token. Direct messages require an accepted friendship. Message history is cursor-paginated; requests and messages are not exposed to other players.

## Automatic battle scope

The ruleset is `shurikendex-vs-fixed-v1`. Moves resolve in simulated 2,000 ms steps when a participant requests `list_battles` or `advance_battle`; there is no continuously running server tick. Speed, Speed IVs, and move timer metadata do not control timing. Each request processes at most one hour of elapsed time, and later requests catch up any remainder. The server owns canonical move data, battle clocks, seeded damage randomness, status and stage state, faint switches, and outcomes. Battle progression uses server time and a transactional revision compare-and-set. Clients cannot submit HP, winner, result, or rewards.

The combat subset uses a generated canonical catalog, ShurikenDex's 1.5×/0.5× type chart, STAB, game stat-star damage, a seeded bounded damage roll, move cycling, automatic switches, and a curated set of status and stat-stage effects. Unsupported status-only move sets fall back to Tackle. Abilities, held items, weather, fields, multihit, and legacy JavaScript move callbacks are outside this version. Level and IV values are range-checked but client-selected; they are not checked against local save progression. Matches are casual, unranked, and grant no rewards.

Legacy `minimal-v1` battles remain read-only archives. The server exposes a safe public projection and keeps hidden state, clocks, PRNG state, and team snapshots private.

## Local two-account E2E test

`supabase/config.jsonc` configures a disposable local project with the app callback on port 4173, local email capture, and the `multiplayer` function. It is not linked to production. The E2E test requires Docker or Podman, local Auth, Inbucket, and the locally served function. It creates temporary users with the local service-role key and rejects non-local URLs. Never export production keys into the test environment.

1. Install and start Docker Engine or Docker Desktop. Install project test dependencies and Chromium if required by the local setup.
2. Start the disposable stack with `npx --yes supabase@latest start`.
3. Serve the function with `npx --yes supabase@latest functions serve multiplayer --no-verify-jwt`.
4. Start the static app with `npm run start:e2e`.
5. Use `npx --yes supabase@latest status` to get the local URL and keys, then run `npm run test:e2e` with local-only `SUPABASE_URL`, `APP_URL`, `INBUCKET_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` values.

The E2E test was not run in the current release validation environment because Docker and Podman were unavailable.

## Tests and verification

Run the repository tests, static checks, and Deno type check:

```sh
npm test
npm run check
npx --yes deno check supabase/functions/multiplayer/index.ts
```

The current suite passes 32 tests. Production smoke checks passed for public `list_players` (HTTP 200) and unauthenticated `list_challenges` (HTTP 401). Two-account behavior still needs a disposable local E2E run. Never expose the service-role key in frontend code or source control.
