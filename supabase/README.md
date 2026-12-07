# Supabase multiplayer backend

The versioned migrations create player profiles, private wallets, teams, battle challenges, battle metadata, hidden battle state, and an append-only wallet ledger. `functions/multiplayer` is a bearer-JWT-authenticated Edge Function for a deliberately small multiplayer API. Currency is in-game value only; it is not money or a cash-equivalent.

## Migration status

The original core and foreign-key-index migrations were applied to the configured Supabase project (versions `20261206181237` and `20261206181541`). The additive server API migration is live as version `20261207021301` (`shurikendex_server_multiplayer_api`); the checked-in file `20261207021301_shurikendex_server_multiplayer_api.sql` matches the remote migration history. It adds the trusted challenge/action procedures and removes browser team-write access.

The `multiplayer` Edge Function v4 is deployed and active with gateway `verify_jwt=false` because it has one public directory action; protected actions verify a supplied bearer token in the handler. The directory also tolerates the publishable-key Bearer header used by the browser client, but invalid tokens are ignored only for `list_players`. Keep the in-function Auth `getUser()` check for protected actions and never expose the service-role key to the browser.

For a local Supabase CLI workflow, authenticate with the CLI, link the intended project, review migration status, and then run `supabase db push`. Do not run `supabase db reset` against a project with data unless a reset is explicitly intended and separately confirmed. Never deploy or expose the service-role key in frontend code.

## Access and security model

Protected `multiplayer` actions require `Authorization: Bearer <Supabase access token>`. The handler verifies it with Supabase Auth, derives the acting player ID from the verified user (never from an action field), and uses a service-role client only inside the trusted Edge Function. `list_players` is the sole public action and permits either no Bearer token or the browser client's publishable-key Bearer header. Configure the normal Edge Function secrets `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. Keep the service-role secret private.

After the new migration, `anon` and `authenticated` retain the existing team SELECT policy but lose direct team insert/update/delete policies and grants. Authenticated users keep participant-only SELECT access to battles and challenges. No browser role can write battle/challenge/hidden state or wallet tables. The new challenge-create, challenge-response, and battle-action RPCs each check `auth.role() = 'service_role'` and have execute grants only for that role. The existing `apply_wallet_transaction` remains service-role-only and idempotent.

## Edge Function actions

Send JSON POST requests to `/functions/v1/multiplayer`, with an `action` property. IDs below are UUIDs. Responses use JSON; list operations cap results at 50. Deploy with `verify_jwt=false` only because this handler validates every bearer token itself and permits the explicitly public `list_players` action without a user session; all other actions reject anonymous requests. Do not remove the in-function token verification.

| Action | Required fields | Behavior |
| --- | --- | --- |
| `publish_team` | `team: { slot, name, format, visibility, team_data, expected_revision? }` | Creates a player's team in slots 1–30, or updates the existing team in that slot only if the current positive `expected_revision` matches. `team_data` is opaque JSON, capped at 24 KB. Visibility is `private` or `public`. |
| `challenge` | `opponent_id`, `team_id` | Challenges a distinct, publicly discoverable player using an owned team snapshot. Duplicate pending challenges are rejected by the database uniqueness constraint. |
| `respond_challenge` | `challenge_id`, `decision: "accept"\|"decline"`, and `team_id` when accepting | Only the challenged player can respond. Accept atomically creates an in-progress battle and hidden initial state; expired invitations are transitioned to `expired`. |
| `list_players` | optional `query`, `limit` | Lists opt-in public profiles using the bounded `get_public_players` RPC. No private profile or unconsented balance data is returned. |
| `list_teams` | none | Lists only the verified player’s team IDs and revisions (without snapshots). |
| `list_challenges` | optional `status`, `limit` | Lists only challenges where the verified player is challenger or opponent. |
| `list_battles` | optional `limit` | Lists the verified player’s battles and a narrow room view: HP/guard, revision, team labels, status and turn. It never returns the full hidden-state JSON or opponent team snapshot. |
| `battle_action` | `battle_id`, `expected_revision`, `command: "strike"\|"brace"` | Submits a command for the verified player. Database state, participant/turn checks, revision CAS, result and winner are server-owned. `command` is separate from top-level `action` to avoid key collision. |

Example request:

```json
{
  "action": "battle_action",
  "battle_id": "3f4adf74-a4aa-4e50-aadc-8d0edbb171ad",
  "expected_revision": 2,
  "command": "strike"
}
```

A stale expected revision, non-current player, completed battle, or unsupported action is rejected. The action endpoint deliberately ignores client-supplied winner, result, HP, or reward fields; those are not inputs to the combat RPC.

## Combat scope and unsupported behavior

This is an authoritative proof-of-boundary combat subset, not a port of the browser game's full battle engine. It starts each combatant at 100 HP. `strike` deals a fixed 20 HP, or 10 HP if the target has a one-use guard. `brace` prepares that one-use guard and deals no damage. Turns alternate, the first knockout ends the match, and a deterministic `minimal-v1` result is recorded. The client now shows rooms, sends revisioned actions, refreshes state after actions, and polls every five seconds while visible. State changes are serialized under row locks and an expected-revision predicate. No rewards are granted.

The current schema does not define a canonical creature-stat catalog, move/effect rules, status effects, random seed protocol, or reward economy. Those rules are intentionally unsupported here; adding rewards, ties, timeouts/forfeits, action idempotency beyond revision CAS, team/member validation, matchmaking, rate limiting, private-player challenges, or the full game combat engine requires explicit product rules and tests. Challenge records still omit joined counterpart display names. Do not treat `minimal-v1` battles as ranked/production balance results.

## Tests and verification

Run the API validator and migration invariant tests with Node's built-in runner (Node 22):

```sh
node --experimental-strip-types --test supabase/functions/multiplayer/index_test.mjs
```

Deno is not installed in the sandbox; Node syntax checks, repository checks, and the seven unit tests pass. Live v4 smoke tests returned HTTP 200 for `list_players` both without Authorization and with the browser publishable-key Bearer header, and HTTP 401 for protected `list_teams` without a session and `list_battles` with an invalid token. Supabase Auth has email/signup enabled and auto-confirm disabled. The Site URL is `https://shurikendex.vercel.app`, with the exact callback `https://shurikendex.vercel.app/` allowlisted; the Vercel page returns HTTP 200 and serves the battle-room markup and client script. Email uses Supabase's default sender (no custom SMTP). A real confirmation email was received, its link returned to the production callback, and Supabase recorded the user as confirmed with a sign-in timestamp. The panel's restored signed-in state, a valid-token protected request, and two-user challenge/battle test remain pending. The project linter reports the publicly executable `get_public_players` SECURITY DEFINER RPC (intentional: it filters to opted-in profiles), `battle_states` RLS without browser policies (intentional: server-only), and unused indexes in the currently empty database.

The public directory RPC is a `SECURITY DEFINER` function intentionally executable by `anon` and `authenticated`; it returns only opt-in public profile columns and balance fields only when `show_balances` is true. `battle_states` has RLS enabled without browser policies by design.
