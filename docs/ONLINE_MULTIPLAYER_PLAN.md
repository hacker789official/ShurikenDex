# Online multiplayer plan

## Goal

Extend the supplied browser game into a shared online experience without replacing the current creature, team, and battle loop. The first release should let a player sign in, establish a profile, publish or hide a team, view other players' permitted profile/team/currency information, challenge another player, finish a battle, and see the server-confirmed result and rewards.

This document describes the long-term target architecture, not a claim that all listed features are complete. The Supabase schema and minimal server API have since been deployed; real-user authentication, two-account testing, full-combat parity, rewards, and operational hardening remain release gates. See the [current multiplayer release roadmap](MULTIPLAYER_ROADMAP.md) for live status and priorities.

## Player-facing scope

1. **Identity and profile:** stable account ID, unique player handle, display name, profile visibility, and safe login/session recovery. Never use a display name as an authorization key.
2. **Public player directory:** search or browse public profiles; show only profile fields the player has chosen to expose. Teams and balances need per-profile visibility settings, with a private-by-default fallback until product choices are finalized.
3. **Team sharing:** store versioned, validated team snapshots attached to their owner; expose a read-only team view when allowed. The browser's existing save remains exportable and usable offline.
4. **Game economy:** one clearly named earned game currency (e.g. credits/tokens) for the first release. The server maintains the balance and an append-only ledger. Every earning/spend is a validated, idempotent server transaction; never accept a client-supplied balance or reward. Make public visibility opt-in. No real-money purchases, wallet, cash-out, or paid currency unless explicitly designed later.
5. **PvP:** challenge/invitation and matchmaking flow, ready check, battle room, turn/action synchronization, server-side validation of legal actions and battle outcomes, final result, and a server-calculated reward. Rooms and reconnect state have explicit expiry/disconnect behavior.
6. **Abuse controls:** rate limits, safe text/profile fields, challenge blocking/reporting, account suspension controls, and privacy-minded logs. Do not expose private email, auth tokens, save files, or opponent secrets in public APIs.

## Trust and consistency boundaries

The browser is an untrusted UI. It may request actions but cannot decide identity, team ownership, battle winner, currency, rewards, or match persistence. Authenticate each request, authorize it against the account and match membership, validate all identifiers and payload sizes, and reject stale or duplicate actions. Match state should be server-owned and deterministic or replayable enough to audit disputed outcomes.

For the first version, prefer turn-based/step-based PvP over frame-perfect real-time combat. It fits the existing auto-battle game and simplifies reconnects and secure outcome validation. If true real-time movement is introduced later, the server must own shared state and the referee; client-reported results are never authoritative.

## Suggested service boundaries

- **Web client:** current HTML/CSS/JavaScript game plus a clearly separated online client adapter. Offline play and local saves continue to work if networking is unavailable.
- **API and session service:** account creation/login, profile settings, team snapshots, player lookup, challenges, battle actions, and transaction history.
- **Battle/match service:** matchmaking or invite rooms, state transitions, action validation, battle resolution, reconnect handling, and result finalization.
- **Database:** relational persistence for accounts, profiles, teams, matches, transactions, and moderation records. Use unique constraints, foreign keys, and transactions for invariants such as one settlement per match.

Use the platform's managed auth/database choices when available; never commit credentials. Keep migrations, schema validation, server tests, and client API types in source control. Only expose public endpoints needed by the browser.

## Minimum data model

| Record | Core fields | Important invariant |
| --- | --- | --- |
| Account | id, auth subject, created_at, status | Auth subject is unique; public responses never reveal credentials. |
| Profile | account_id, handle, display_name, visibility flags | Handle is normalized and unique; sensitive fields are private. |
| Team | id, owner_id, name, version, snapshot, visibility, updated_at | Owner is server-derived; snapshots are validated against game data. |
| Wallet | account_id, currency_code, balance | Balance never goes below zero; server is the only writer. |
| Ledger entry | id, account_id, match_id, delta, reason, idempotency_key, created_at | A settlement/reward key is unique; no client writes. |
| Match | id, status, participant IDs, team snapshots, state/version, timestamps | Only participants may read/act; only one terminal result/reward settlement. |
| Match action | match_id, actor_id, sequence, action, result | Actor must be a participant; sequence is monotonic and duplicate-safe. |
| Challenge | id, sender_id, recipient_id, status, expires_at | Only recipient accepts; blocked users cannot challenge. |

Names and exact fields may change after reviewing the existing code and chosen hosting/database. Never persist passwords directly; use a reputable managed auth provider or proven password hashing/session implementation.

## Rollout phases

**Phase 0 — foundations:** preserve and document local play, map existing team/save data, add schema and input-validation tests, establish health and deployment configuration.

**Phase 1 — identity and profiles:** accounts, sessions, profile privacy, player directory, and clear sign-in/offline states.

**Phase 2 — team publishing and economy:** validate and publish team snapshots; show opted-in balances; add server-owned ledger with testable idempotent transaction behavior.

**Phase 3 — PvP:** challenge/matchmaking, server-authoritative battle turns and results, disconnect recovery, and exactly-once reward settlement.

**Phase 4 — operations:** abuse reporting/blocking, moderation tools, observability and alerts, backups/restore tests, load tests, privacy review, and staged release.

Do not describe an online phase as complete until it has been deployed to a real host and verified from two separate browsers/devices through the public TLS endpoint.

## Acceptance checks

- Two independently authenticated browser sessions can discover each other only according to profile visibility.
- A player cannot change another player's profile, team, balance, match, or reward by editing a browser request.
- A published team is a read-only snapshot; later owner changes do not silently alter an active match.
- A match can be accepted, played, completed, reconnected, and rejected when an illegal/stale action is submitted.
- Replaying a reward request never duplicates currency; parallel settlements cannot create two rewards.
- Negative, malformed, oversized, spoofed, or unauthorized inputs fail safely and are rate limited.
- Existing local saves can still be exported/imported and offline gameplay remains available.
- The behavior above is tested both in server tests and against the deployed public service; localhost-only success is not production readiness.
