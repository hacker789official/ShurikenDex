# Supabase multiplayer backend

The versioned migrations create player profiles, private wallets, teams, battle challenges, battle metadata, hidden battle state, and an append-only wallet ledger. `functions/multiplayer` is a bearer-JWT-authenticated Edge Function for a deliberately small multiplayer API. Currency is in-game value only; it is not money or a cash-equivalent.

## Migration status

The original core and foreign-key-index migrations were applied to the configured Supabase project (versions `20261206181237` and `20261206181541`). The additive server API migration is live as version `20261207021301` (`shurikendex_server_multiplayer_api`); the checked-in file `20261207021301_shurikendex_server_multiplayer_api.sql` matches the remote migration history. It adds the trusted challenge/action procedures and removes browser team-write access. The presence migration is applied to production as version `20261207131753` (`shurikendex_player_presence`), and the checked-in file `20261207131753_shurikendex_player_presence.sql` matches the remote migration history. It adds a server-only presence table, service-role-only heartbeat RPC, and expanded public-directory projection. The hosted project is `nkrivafzcvsvwobniqow`.

The `multiplayer` Edge Function v5 is deployed and active with gateway `verify_jwt=false` because it has one public directory action; protected actions verify a supplied bearer token in the handler. The directory also tolerates the publishable-key Bearer header used by the browser client, but invalid tokens are ignored only for `list_players`. Keep the in-function Auth `getUser()` check for protected actions and never expose the service-role key to the browser.

For the disposable local E2E stack below, Docker must be installed and running; no account login, remote project link, or hosted-project key is required. Keep local testing separate from production deployment. Never run `supabase db reset` against a project with data unless a reset is explicitly intended and separately confirmed. Never deploy or expose the service-role key in frontend code.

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
| `get_profile_visibility` | none | Returns the verified player's current public/private profile setting. |
| `set_profile_visibility` | `visibility: "public" | "private"` | Changes only the verified player's directory visibility; profile creation remains private by default. |
| `presence_heartbeat` | `session_id` UUID | Renews the current browser tab's 60-second presence lease using database time. |
| `presence_leave` | `session_id` UUID | Marks the current browser tab's presence lease offline. Lost clients expire after the lease timeout. |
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

## Local two-account E2E test

`supabase/config.jsonc` configures a disposable local project with the app callback on port 4173, local email capture, and the `multiplayer` function's in-handler JWT verification. It is not linked to the hosted project. Do not run deployment commands for this E2E flow.

1. Install Docker Desktop/Engine and make sure its daemon is running. In the repo, run `npm ci` and install Chromium once with `npx playwright install chromium`.
2. Start the disposable stack with `npx --yes supabase@latest start`. This applies the checked-in migrations to the local database; it does not deploy or change the hosted project.
3. In a second terminal, start the function with `npx --yes supabase@latest functions serve multiplayer --no-verify-jwt`.
4. In another terminal, start the static app with `npm run start:e2e`.
5. Run `npx --yes supabase@latest status` and set `SUPABASE_URL=http://127.0.0.1:54321`, `APP_URL=http://127.0.0.1:4173`, `INBUCKET_URL=http://127.0.0.1:54324`, plus the local `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` shown by that command. In a fourth terminal, run `npm run test:e2e`.

The test refuses non-loopback app, Supabase, or Inbucket URLs; it creates two uniquely named local Auth users, signs each in through a separate Playwright context and Inbucket magic link, verifies reciprocal online visibility and last-seen behavior, toggles one profile private, and deletes its local test users afterward. Never export hosted project keys into these test variables. If a test fails before cleanup completes, delete only the uniquely prefixed local E2E users from the local Auth instance.

## Tests and verification

Run the API validator and migration invariant tests with Node's built-in runner (Node 22):

```sh
node --experimental-strip-types --test supabase/functions/multiplayer/index_test.mjs
```

Deno is not installed in the sandbox; Node syntax checks, repository checks, and the nine unit tests pass. The Playwright E2E script was not run here because Docker/Podman and a local Supabase stack are unavailable. Production migration version `20261207131753` and Edge Function v5 are deployed; the migration's public RPC shape/grants and server-only heartbeat RPC grant were verified. The Site URL is `https://shurikendex.vercel.app`, with the exact callback `https://shurikendex.vercel.app/` allowlisted. Email uses Supabase's default sender (no custom SMTP); a real confirmation email was received previously and the user was recorded as confirmed. The production UI session, a valid-token protected request, and two-account E2E remain unverified; multiplayer remains experimental. The project linter reports the publicly executable `get_public_players` SECURITY DEFINER RPC (intentional: it filters to opted-in profiles), `battle_states` RLS without browser policies (intentional: server-only), and unused indexes in the currently empty database.

The public directory RPC is a `SECURITY DEFINER` function intentionally executable by `anon` and `authenticated`; it returns only opt-in public profile columns and balance fields only when `show_balances` is true. `battle_states` has RLS enabled without browser policies by design.
