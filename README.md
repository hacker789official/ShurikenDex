# ShurikenDex

**ShurikenDex** is a browser-based creature collection and expedition game. Offline play remains available, and multiplayer is an opt-in Supabase layer.

> **Unofficial fan project.** Pokémon and related characters, names, and marks belong to their respective owners. See [Licensing and asset attribution](docs/LICENSING.md) before reusing or redistributing anything from this repository.

## Play locally

A modern browser is sufficient. Serve the project over HTTP rather than opening `index.html` as a `file://` URL.

```bash
git clone https://github.com/hacker789official/ShurikenDex.git
cd ShurikenDex
python3 -m http.server 8000
```

Open <http://localhost:8000>. Stop the server with `Ctrl+C`. If npm is installed, `npm start` runs the same static server without installing dependencies.

## Game features

The browser client includes a creature collection and searchable Pokédex, team management, training and exploration battles, items and shops, customization, and import/export of local save data. Training now advances at most one wave per faint and reports completion and rewards once after the final wave.

Progress is stored locally in the browser profile and site origin. Online accounts do not back up or synchronize `localStorage.gameData`.

## Multiplayer status

The experimental, opt-in Online panel supports Supabase email-link sign-in, private-by-default profiles, public-player discovery, presence and last-seen status, team snapshots, challenge invitations, friend requests, and private direct messages between accepted friends. Messages and social lists use bounded, cursor-based pagination.

The deployed `multiplayer` Edge Function is version 6. Production migration history is aligned with the repository at `20261210081950` (social features) and `20261210082025` (automatic VS battles). Smoke tests returned HTTP 200 for the public player directory and HTTP 401 for a protected request without a user session. Gateway JWT verification remains disabled so the public directory can be called; protected routes validate the Supabase user token inside the function.

The public directory returns profile fields such as bio and avatar URL. Balance fields are exposed only when a player enables `show_balances`, which defaults to false. Opted-in public profiles remain listed even after going offline; stale last-seen timestamps are suppressed.

Accepted challenges run **automatic combat at a simulated fixed 2,000 ms cadence** when a participant requests a battle refresh. There is no always-on server timer. Each request processes up to one hour of elapsed combat, and later requests catch up any remaining backlog. Pokémon Speed does not determine move timing. The server owns battle snapshots, state, outcomes, and seeded randomness. The versioned `shurikendex-vs-fixed-v1` ruleset uses a generated species/move catalog, ShurikenDex's type chart, stat-star damage, STAB, and a curated subset of status and stat-stage effects. It is not full exploration-battle parity. Abilities, held items, weather, fields, and several legacy move effects are not supported. Battles are casual and unranked, and they grant no rewards. Submitted levels and IVs are bounded but are not verified against server-owned progression.

The local two-account Playwright test is checked in at `tests/e2e/online-presence.spec.mjs`. It was not run in the release validation environment because Docker and Podman were unavailable. See the [multiplayer roadmap](docs/MULTIPLAYER_ROADMAP.md), [online client contract](docs/ONLINE_CLIENT.md), and [Supabase setup](supabase/README.md) for implementation details and limits.

## Repository checks

```bash
npm test
npm run check
npx --yes deno check supabase/functions/multiplayer/index.ts
```

The Node test suite covers social validation and access rules, automatic battle cadence and state, and Training faint/reward behavior. The repository checker validates JavaScript syntax and local/external HTML and CSS references. No npm packages are required for the game itself.

## Project map

```text
.
├── index.html                 # Game shell and ordered script loading
├── styles.css                 # Layout, themes, and responsive styling
├── scripts/                   # Gameplay, catalogs, and online client
├── img/                       # Game artwork and other visual assets
├── docs/                      # Architecture, privacy, licensing, and multiplayer docs
├── supabase/                  # Versioned migrations and Edge Function
└── .github/                   # CI and issue/PR templates
```

Read [Architecture](docs/ARCHITECTURE.md), [Save data and privacy](docs/DATA_AND_PRIVACY.md), [Licensing and asset attribution](docs/LICENSING.md), and [Supabase setup](supabase/README.md). Contributor guidance is in [CONTRIBUTING.md](CONTRIBUTING.md).

## Save data

Progress is stored in browser `localStorage` under the `gameData` key. Use **Settings → Export Data** to back up progress before clearing browser data or moving to another device. Online identity, teams, friends, messages, and battles do not synchronize the offline save.

## License and ownership

No blanket open-source license is granted for the original game or its artwork by this repository. Third-party components retain their own licenses, and Pokémon-related content is owned by its respective rights holders. Read [docs/LICENSING.md](docs/LICENSING.md) before using or redistributing any part of the project.
