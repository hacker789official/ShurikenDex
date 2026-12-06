# Supabase schema

The versioned migration in `migrations/` creates the multiplayer database foundation: player profiles, private wallets, teams, battle challenges, battle metadata, hidden battle state, and an append-only wallet ledger. It enables row-level security, provisions a player profile and wallet after signup, exposes an opt-in bounded public-player lookup, and supplies an atomic idempotent wallet settlement function for a trusted backend.

## Applied status

The schema was applied to the Supabase project on 2026-12-06. Supabase records version `20261206181237` (`20261206174500_shurikendex_multiplayer_core`) for the core schema and version `20261206181541` (`20261206181500_shurikendex_foreign_key_indexes`) for the follow-up indexes. Verification confirmed all seven tables in `public`, with RLS enabled on each; all are currently empty. Both local migration filenames match their recorded remote versions so a later CLI deployment can recognize them as already applied.

The database was initially unreachable while hibernated. After the project finished waking, the authenticated connector returned successfully for table/migration inspection and bounded SQL queries. The final automated health check completed without health findings. At final verification, the Supabase Dashboard overview still displayed `Unhealthy` and `No migrations`, despite the management API confirming both applied versions; treat those overview cards as stale/inconsistent and rely on the verified migration and SQL results unless the dashboard refreshes.

## Applying in another environment

This repository does not contain Supabase credentials. For a local Supabase CLI workflow, authenticate with the CLI, link the intended project, review migration status, then run `supabase db push`. For direct cloud setup, use the Supabase management MCP migration tool or the Supabase SQL editor. Never run `supabase db reset` against a project with data unless a reset is explicitly intended and separately confirmed.

After any schema change, inspect the resulting tables, confirm RLS and grants, and run Supabase security/database checks. Commit each migration so later environments can reproduce it.

## Access and security model

`anon` can read only profiles explicitly marked public and teams made public by owners who also expose their teams. Authenticated users can edit only their own profile and teams and can read only their own wallet/history and participating battle/challenge rows. Browser roles cannot create or update wallets, ledger entries, challenges, battle records, or hidden battle state. `apply_wallet_transaction` is executable only by `service_role`, uses row locking, rejects negative balances, and makes ledger application idempotent.

Supabase's linter reports two expected warnings because `get_public_players` is a public `SECURITY DEFINER` RPC callable by `anon` and `authenticated`. This is intentional: it returns only opted-in public profiles, reveals balances only when `show_balances` is true, truncates search input, and caps results at 50. Review the [anonymous security-definer function check](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable) and [authenticated security-definer function check](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable) before changing that exposure.

The linter also reports `battle_states` as RLS-enabled without a policy. That is intentional: browser roles receive no grants or policies for this table; only trusted server-side code should access hidden battle state. See the [RLS-without-policy check](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy).

The follow-up migration adds indexes for `battle_challenges.battle_id`, `battles.current_turn_player_id`, `battles.winner_id`, and `wallet_ledger.battle_id`; SQL verification confirmed all four exist, and the linter no longer reports unindexed foreign keys. It now reports nine indexes as unused, which is expected while the tables are empty. Revisit index usage after the game generates representative traffic rather than removing indexes based only on the current empty-database snapshot.

The Supabase publishable/anon key is intended for browser use; it is not a secret and must be paired with RLS. The service-role key bypasses RLS and must exist only in a trusted backend secret store. Never commit Supabase credentials or paste them into issue reports.

## Remaining multiplayer work

The schema is not a complete battle API, and the current browser game is not connected to Supabase. Implement authentication and local-save migration, then add trusted Edge Functions/server logic to create challenges, validate team snapshots and battle actions, resolve battles authoritatively, update hidden battle state, and settle rewards. Do not allow browser code to write battle results or call privileged wallet settlement. Currency in this schema is in-game only, not real money.
