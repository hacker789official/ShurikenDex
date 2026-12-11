# Online client integration

The static game uses the Supabase JavaScript v2 CDN and a browser-safe publishable key. All multiplayer reads and writes go through the `multiplayer` Edge Function. The browser never writes directly to protected tables and never contains a service-role key. The adapter does not read, write, or upload `localStorage.gameData`.

## Setup and deployment

The Supabase URL and publishable key are in `scripts/online.js`. The client loads `@supabase/supabase-js@2` from jsDelivr. Serve the game from a stable HTTPS URL for production authentication; localhost is suitable for local testing.

Supabase Authentication → URL Configuration must use the production origin as the Site URL and allow the exact deployed game URL under Redirect URLs. Magic-link requests return to the current page URL. Configure email delivery and templates as needed.

The production project is `nkrivafzcvsvwobniqow`. Its remote migration history matches the checked-in versions `20261210081950` (`shurikendex_social`) and `20261210082025` (`shurikendex_vs_auto_battles`), following the earlier core, API, presence, and challenge-snapshot migrations. The `multiplayer` Edge Function is active at version 6. Gateway `verify_jwt` is disabled because `list_players` is public; every protected action verifies the bearer token in the handler. Production smoke tests returned HTTP 200 for `list_players` and HTTP 401 for unauthenticated `list_challenges`.

## Edge Function request contract

Each call is `supabase.functions.invoke("multiplayer", { body: { action, ...payload } })`. Protected actions derive the player ID from the verified Supabase session, not from request fields. Invalid or missing user tokens are rejected for protected actions. `list_players` is public and returns only opt-in public profiles.

| Action | Auth | Request payload after `action` | Behavior |
| --- | --- | --- | --- |
| `list_players` | Optional | `{ query?, limit? }` | Returns opted-in profile fields, including bio and avatar URL. Balances appear only when `show_balances` is enabled (false by default); stale last-seen timestamps are suppressed. |
| `get_profile_visibility` | Required | `{}` | Returns the signed-in player's own visibility. |
| `set_profile_visibility` | Required | `{ visibility: "public" | "private" }` | Changes directory visibility; new profiles default to private. |
| `presence_heartbeat` | Required | `{ session_id }` | Renews this browser tab's 60-second presence lease. |
| `presence_leave` | Required | `{ session_id }` | Expires this tab's lease on sign-out, panel close, or hide. |
| `search_players` | Required | `{ query, limit?, cursor? }` | Searches discoverable players; page size is capped at 50. |
| `list_friends` | Required | `{ limit?, cursor? }` | Lists the signed-in player's accepted friends. |
| `list_friend_requests` | Required | `{ direction: "inbox" | "outbox", limit?, cursor? }` | Lists incoming or outgoing requests. |
| `send_friend_request` | Required | `{ player_id }` | Sends a request to another player. |
| `respond_friend_request` | Required | `{ request_id, decision: "accept" | "decline" }` | Accepts or declines an incoming request. |
| `remove_friend` | Required | `{ player_id }` | Removes an accepted friendship and pending requests between the pair. |
| `send_message` | Required | `{ recipient_id, text }` | Sends a private message to an accepted friend. Text is trimmed and limited to 1–1,000 Unicode characters. |
| `list_messages` | Required | `{ player_id, limit?, cursor? }` | Lists a friend's conversation in pages, newest first. |
| `publish_team` | Required | `{ team: { slot, name, format, visibility, team_data, expected_revision? } }` | Publishes a bounded team snapshot; updates use optimistic revisions. |
| `list_teams` | Required | `{}` | Returns the owner's team IDs, slots, visibility, and revisions, not snapshots. |
| `list_challenges` | Required | `{ limit?, status? }` | Returns only challenge rows where the signed-in player is a participant. |
| `challenge` | Required | `{ opponent_id, team_id }` | Challenges a distinct discoverable player with an owned team snapshot. |
| `respond_challenge` | Required | `{ challenge_id, decision: "accept" | "decline", team_id? }` | Only the challenged player can respond; acceptance atomically creates the match. |
| `list_battles` | Required | `{ limit? }` | Returns the caller's narrow room projection and advances server-time combat before returning. |
| `advance_battle` | Required | `{ battle_id, expected_revision? }` | Advances one participant's battle to server time; stale expected revisions are rejected. |

List limits are bounded at 50. Social list responses include `has_more` and a validated `next_cursor`; pass that cursor back to load older pages. Cursor fields are opaque to the UI except for server-side validation.

`publish_team` sends a versioned, minimal preview-team representation. Empty slots use null IDs. The request contains six slots of opaque `team_data`; it never includes the offline save, active battle state, inventory, currency, progress, or complete creature records. Teams default to private visibility.

## Friends and direct messages

Friend requests, accepted friendships, and direct messages are stored in RLS-protected tables. The server derives the actor from the verified token and calls service-role-only RPCs. Messages can be sent only between accepted friends. The client refreshes social state after writes and paginates message history so older conversations are available without loading an unbounded transcript.

The social routes validate UUIDs, query lengths, message length, control characters, page sizes, and cursor shapes. Database errors are returned as generic user-facing messages rather than raw SQL details.

## Presence and profile visibility

Presence is tracked per player and browser tab in the server-only `player_presence` table. A heartbeat renews a 60-second lease every 20 seconds while the Online panel is open and visible. A lost connection expires automatically. Opted-in public profiles remain listed after going offline; a last-seen timestamp older than 30 days is suppressed. Profile visibility does not change team visibility.

The public directory may expose profile bio and avatar URL. Balance fields are returned only when `show_balances` is true; the setting defaults to false. Players should enable public visibility only when they want these public profile fields discoverable.

## Automatic battle-room behavior

Accepted challenges start the versioned `shurikendex-vs-fixed-v1` ruleset. Both sides' moves resolve automatically at a simulated fixed 2,000 ms cadence when a participant requests `list_battles` or `advance_battle`; there is no continuously running server tick. Speed, Speed IVs, and move timer metadata do not control timing. Each request processes at most one hour of elapsed time, and later requests catch up any remaining backlog. The client has no Strike/Brace controls. Server time, server-owned hidden state, revision checks, and a transactional RPC determine battle progress and outcomes.

The supported combat subset uses canonical server-side species and move data, ShurikenDex's 1.5×/0.5× type chart, STAB, levels and game stat-star damage, seeded bounded damage variance, automatic move cycling, switches after a faint, and curated status and stat-stage effects. Unsupported status-only move sets fall back to Tackle. This is not exact exploration-mode parity: abilities, held items, weather, fields, multihit, and legacy JavaScript move callbacks are not implemented. Levels and IVs are range-checked but remain client-selected; the server does not verify them against offline progression. Battles are casual and unranked, and grant no rewards.

The public battle response omits private hidden state, clocks, PRNG state, and internal snapshots. `list_battles` and `advance_battle` advance elapsed server time and reject a stale revision when one is supplied. Legacy `minimal-v1` rooms are shown as read-only archives. The UI's room polling is a delivery mechanism, not the authority.

## Offline compatibility and release gate

Offline play and local saves continue to work without a network connection. Online state is not an account backup for `gameData`.

The local two-account Playwright test is `tests/e2e/online-presence.spec.mjs`. It requires a disposable local Supabase stack, Docker, local Auth, the Inbucket mail catcher, and the locally served function. It creates temporary users with the local service-role key and rejects non-local URLs. The test was not run in the current release validation environment because Docker and Podman were unavailable. Do not point it at production or place service-role values in the frontend or source control.
