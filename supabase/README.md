# Supabase schema

The versioned migration in `migrations/` creates the multiplayer database foundation: player profiles, private wallets, teams, battle challenges, battle metadata, hidden battle state, and an append-only wallet ledger. It also enables row-level security, creates the auth-user profile/wallet bootstrap trigger, exposes only public opt-in profile/balance data through a bounded RPC, and provides an atomic idempotent wallet settlement function for a trusted backend.

## Applying the migration

This repository is not linked to a Supabase project by committing project credentials. For a local Supabase CLI workflow, authenticate with the CLI, link the intended project, review the migration, then run `supabase db push`. For direct cloud setup, apply the same SQL through the Supabase management MCP migration tool or the Supabase SQL editor. Never run `supabase db reset` against a project with data unless a reset is explicitly intended and separately confirmed.

After application, inspect the `public` tables, confirm RLS is enabled, and run Supabase security/database checks. Commit the migration file with every schema change so that later environments can reproduce it.

## Security model

`anon` can only discover profiles/teams explicitly made public. Authenticated users can edit only their own profile and teams and can read only their own wallet/history and participating battle/challenge rows. Wallet balance changes, challenge creation/acceptance, battle transitions, and the contents of `battle_states` are server-side responsibilities. `apply_wallet_transaction` is executable only by `service_role`, uses row locking, rejects negative balances, and guarantees one ledger application per idempotency key.

The Supabase publishable/anon key is intended for browser use; it is not a secret and must be paired with these RLS policies. The service-role key bypasses RLS and must only exist in a trusted backend secret store. Never commit Supabase credentials or paste them into issue reports.

## Current limitation

The migration is syntax-checked locally but has **not** been applied remotely. Supabase MCP read-only table/migration inspection and an information-schema query have repeatedly failed with connection timeouts. The remote schema was not verified; inspect it successfully before applying this migration.

This migration defines the data layer, not a complete battle API. The game still needs an authenticated server/Edge Function layer that creates challenges, validates team snapshots and battle actions, resolves battles authoritatively, updates battle state, and settles rewards. Do not let browser code call privileged settlement or write battle results.
