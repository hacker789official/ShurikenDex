# Online client integration

This is a frontend-only adapter for the existing static game. It uses the Supabase JavaScript v2 CDN and the project's browser-safe publishable key. It does **not** change or upload `localStorage.gameData`; the offline game and its save/load/export/import behavior remain local. Online operations use the authenticated Supabase Edge Function named `multiplayer` only. The browser does not write directly to tables or contain a service-role key.

## Setup and email redirects

The Supabase URL and publishable key are in `scripts/online.js`. The client loads `@supabase/supabase-js@2` from jsDelivr. Serve the game from a stable HTTPS URL for production authentication (localhost is suitable for local testing).

Supabase Authentication → URL Configuration must use the production origin as the Site URL and allow the exact deployed game URL (including any path) under Redirect URLs. Magic-link sign-in requests redirect to the current page URL. Configure email delivery/template behavior as appropriate.

The server API migration is live as version `20261207021301` (`shurikendex_server_multiplayer_api`), the presence migration is live as version `20261207131753` (`shurikendex_player_presence`), and `multiplayer` Edge Function v5 is active. The directory RPC return shape and grants were verified after migration; the heartbeat RPC is not executable by `anon`. The Vercel page and script now serve the profile visibility control and presence/last-seen client. Supabase Auth has email/signup enabled and auto-confirm disabled. The Site URL is `https://shurikendex.vercel.app`, and the exact root callback `https://shurikendex.vercel.app/` is allowlisted. Email uses the default sender (no custom SMTP). A real confirmation email was received previously, its link returned to the production callback, and Supabase recorded the email as confirmed with a sign-in timestamp. Production restored-session behavior, a valid-token protected request, and the two-account local E2E test remain unverified, so multiplayer remains experimental.

## Edge Function request contract

Each call is `supabase.functions.invoke("multiplayer", { body: { action, ...payload } })`. The function verifies bearer tokens itself; its gateway deployment uses `verify_jwt=false` only to allow the public directory request, including the publishable-key Bearer header emitted by the browser client. Invalid tokens are ignored only for `list_players`; every other action requires a verified session. It returns JSON and non-2xx status codes for failures.

| Action | Auth | Request payload after `action` | Behavior |
| --- | --- | --- | --- |
| `list_players` | Optional (public directory) | `{ limit: 50 }` | Returns only opt-in public profiles; no private profile or unconsented balances. |
| `get_profile_visibility` | Required | `{}` | Returns the signed-in player's own `profile_visibility`. |
| `set_profile_visibility` | Required | `{ visibility: "public" | "private" }` | Changes only the signed-in player's directory visibility. New profiles remain private by default. |
| `presence_heartbeat` | Required | `{ session_id }` | Renews this browser tab's presence lease for 60 seconds. The client renews every 20 seconds while the Online panel is open and visible. |
| `presence_leave` | Required | `{ session_id }` | Expires this tab's lease on sign-out, panel close, or tab hide. A lost connection expires automatically. |
| `list_teams` | Required | `{}` | Returns the signed-in owner's team IDs, slots, visibility, and revisions; not team snapshots. |
| `list_challenges` | Required | `{ limit: 50 }` | Returns only challenge rows where the signed-in player is challenger or opponent. |
| `challenge` | Required | `{ opponent_id, team_id }` | Challenges a distinct, publicly discoverable player using the caller's owned team snapshot. |
| `respond_challenge` | Required | `{ challenge_id, decision: "accept" | "decline", team_id? }` | Only the challenged player can respond; acceptance atomically creates the match. |
| `publish_team` | Required | `{ team: { slot, name, format, visibility, team_data, expected_revision? } }` | Publishes a bounded selected-team snapshot; updates use optimistic revision checks. |
| `list_battles` | Required | `{ limit: 20 }` | Returns only the caller's battle rooms and a narrow state projection: HP, guard, revision, turn, status and team labels. Hidden state is not returned wholesale. |
| `battle_action` | Required | `{ battle_id, expected_revision, command: "strike" | "brace" }` | Applies a server-owned, current-turn action. The client cannot supply HP, winner, result or reward. `command` is distinct from top-level `action`. |

The API action `battle_action` is the route discriminator; the combat operation is carried in `command`. Example:

```json
{
  "action": "battle_action",
  "battle_id": "3f4adf74-a4aa-4e50-aadc-8d0edbb171ad",
  "expected_revision": 2,
  "command": "strike"
}
```

`publish_team` sends only a versioned, minimal preview-team representation; empty slots have null IDs:

```json
{
  "schemaVersion": 1,
  "game": "ShurikenDex",
  "name": "Team 1",
  "slots": [
    { "slot": 1, "pokemonId": "...", "heldItemId": null }
  ]
}
```

The actual request sends all six slots as opaque `team_data`, never `saved`, active battle state, item inventory, progress, complete creature records, or the full offline save. It extracts IDs from `saved.previewTeams[saved.currentPreviewTeam]` at click time. Published teams default to private visibility. The online client loads the player's team IDs to choose for challenge creation/acceptance; if no matching team is published, it asks the player to publish first.

## Battle-room behavior

Accepted matches appear under **Battle rooms**. The client displays server HP, turn owner, status and revision, enables Strike/Brace only on the authenticated player's turn, sends the observed `expected_revision`, then reloads the server view. A stale revision is rejected and refreshed instead of being guessed locally. While the panel is open and visible, active rooms poll every five seconds; opening the panel after a reload also reloads rooms from the server. Polling is a delivery mechanism, not authority.

Presence is tracked per player and browser tab in the server-only `player_presence` table. The public directory returns `online_now` and `last_seen_at` only for profiles that have opted into public visibility. Online status expires 60 seconds after the last heartbeat; while the panel is open and visible, clients renew every 20 seconds and refresh the directory. Timestamps older than 30 days are not exposed. Private profiles are omitted entirely. The profile toggle changes only profile discoverability; it does not change team visibility.

The current trusted `minimal-v1` ruleset is only a boundary test: 100 HP each, Strike for 20 damage (10 into a one-use guard), Brace to set that guard, alternating turns, and no rewards. It is not the game's full exploration combat engine and must not be marketed as ranked or production balance.

All server-provided names and statuses are rendered with DOM `textContent`. Protected operations derive player identity from the verified bearer token. The server enforces participant checks, bounded inputs, current-turn checks and revision CAS. It does not yet provide profile-name editing, block/report, rate limits, a full combat engine, or reward settlement.

## Offline compatibility and release gate

If the user is offline, online controls stop and the UI says so. It does not mutate local game state as a fallback. Keep offline play available and do not assume account backup or synchronization. Before public release, verify the post-callback signed-in UI and one valid-token protected request (email delivery/confirmation and the production redirect have passed), then run two separate accounts/devices through profile privacy, presence expiry, team publication, challenge acceptance/decline, battle turns, stale actions, disconnect/reconnect and authorization checks.

## Local two-account Playwright test

The local E2E test is `tests/e2e/online-presence.spec.mjs`. It is intended only for a disposable local Supabase stack: it requires local Auth, the Inbucket mail catcher, and the locally served `multiplayer` function. It creates unique temporary users using the local service-role key and deletes them in cleanup. It must reject non-local Supabase URLs. Do not point the test at production or put local service-role values in the frontend or source control. See `supabase/README.md` for local startup and test commands.
