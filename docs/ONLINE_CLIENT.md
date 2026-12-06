# Online client integration

This is a frontend-only adapter for the existing static game. It uses the Supabase JavaScript v2 CDN and the project's browser-safe publishable key. It does **not** change or upload `localStorage.gameData`; the offline game and its save/load/export/import behavior remain local. Online operations use the authenticated Supabase Edge Function named `multiplayer` only. The browser does not write directly to tables or contain a service-role key.

## Setup and email redirects

The Supabase URL and publishable key are in `scripts/online.js`. The client loads `@supabase/supabase-js@2` from jsDelivr. Serve the game from a stable HTTPS URL for production authentication (localhost is suitable for local testing).

**Dashboard configuration required:** In Supabase Authentication → URL Configuration, configure the production site as the Site URL and allow the exact deployed game URL (including any path) under Redirect URLs. Magic-link sign-in requests redirect to the current page URL. If the URL is not allowed, the provider can reject or redirect sign-in unexpectedly. Configure email templates/provider delivery in Supabase as appropriate. The UI displays this status note so the requirement is visible.

The `multiplayer` Edge Function is not part of this client change and must be deployed separately. Until it is available, authenticated calls display function errors; the game remains playable offline. Current repository documentation says the backend API is not yet complete. This client contract is an integration proposal, not a claim that the actions are deployed or verified.

## Edge Function request contract

Each call is `supabase.functions.invoke("multiplayer", { body: { action, ...payload } })`. The function verifies bearer tokens itself; its Supabase gateway deployment must allow the anonymous directory request, while every non-directory action is rejected without a verified session. It returns JSON and non-2xx status codes for failures.

| Action | Auth | Request payload after `action` | Expected successful response |
| --- | --- | --- | --- |
| `list_players` | Optional (public directory) | `{ limit: 50 }` | `{ players: [{ id, handle, display_name }] }`, containing only public profiles and no email/private data. |
| `list_teams` | Required | `{}` | `{ teams: [{ id, slot, revision, ... }] }` for the signed-in owner only. |
| `list_challenges` | Required | `{ limit: 50 }` | `{ challenges: [...] }`. The client separates rows by challenger/opponent IDs; names are not currently joined. |
| `challenge` | Required | `{ opponent_id, team_id }` | `{ challenge: { id, status } }` or equivalent success object. Sender identity must come from the JWT, never the request body. |
| `respond_challenge` | Required | `{ challenge_id, decision: "accept" | "decline", team_id? }` | `{ challenge: { id, status } }`. Server must authorize the recipient. |
| `publish_team` | Required | `{ team: { slot, name, format, visibility, team_data, expected_revision? } }` | `{ team: { id, revision, ... } }`. Owner identity is server-derived; updates use optimistic revision checks. |
| `battle_action` | Required | `{ battle_id, expected_revision, action: "strike" | "brace" }` | Server-derived battle status/result/revision. Client cannot submit HP, winner, or rewards. |

`publish_team` sends only this versioned, minimal preview-team representation; empty slots have null IDs:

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

The actual request sends all six slots as opaque `team_data`, never `saved`, active battle state, item inventory, progress, complete Pokémon records, or the full offline save. It extracts IDs from `saved.previewTeams[saved.currentPreviewTeam]` at click time. Published teams default to private visibility. The client loads the player's own remote team IDs so they can be selected for challenge creation/acceptance; if no matching team is published, the UI asks the player to publish first.

All server-provided names and statuses are rendered with DOM `textContent`. The adapter does not interpolate remote strings into HTML or call database table APIs. The server applies profile privacy and participant checks, bounded input validation, and revision checks. It does not yet implement rate limits, moderation/blocking, profile-privacy controls in the UI, or account progression proof.

## Current scope and limitations

- Email magic-link authentication, Supabase-managed session persistence/restoration, sign-out, and a visible offline state are implemented.
- The public-player list, challenge inbox/outbox, create/respond buttons, and selected-team snapshot publish UI depend on the function contract above.
- The server creates matches and provides an authoritative `minimal-v1` combat action endpoint, but the game has no online battle-room UI, polling/reconnect interface, or reward settlement. This is not parity with the existing PvE rules.
- The public-player browse call is anonymous-capable; challenge listing/mutations and team publication require an authenticated session. The function must enforce this independently.
- The UI does not infer successful publication or challenge state until a request succeeds, and it never falls back to local mutations when the network is unavailable.
