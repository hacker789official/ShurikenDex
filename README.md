# ShurikenDex

**ShurikenDex** — a browser-based creature collection and expedition game.

ShurikenDex is a static HTML/CSS/JavaScript browser game that preserves offline play and local saves while adding an opt-in Supabase multiplayer layer. Online authentication, private team snapshot sync, public-player browsing, and challenge management are implemented in the client; a minimal trusted server combat subset is defined in the Edge Function and SQL migration.

> **Unofficial fan project.** Pokémon and related characters, names, and marks belong to their respective owners. See [Licensing and asset attribution](docs/LICENSING.md) before reusing or redistributing anything from this repository.

## Play the current game locally

A modern browser is sufficient to play. Serving over HTTP is recommended instead of opening `index.html` as a `file://` URL.

```bash
git clone https://github.com/hacker789official/ShurikenDex.git
cd ShurikenDex
python3 -m http.server 8000
```

Open <http://localhost:8000>. Stop the server with `Ctrl+C`.

Or use the convenience command below if npm is installed. It installs no dependencies:

```bash
npm start
```

## Current game features

The existing client includes a creature collection and searchable Pokédex, team management, training and exploration battles, items and shops, customization, and import/export of local save data. The current game stores progress only in the browser profile and site origin.

Admin and cheat tools are hidden unless unlocked for the current page session. The passcode is bundled in the browser JavaScript and is only a convenience lock for local tools; it is not authentication and must not protect online accounts, currency, or battle outcomes.

## Multiplayer direction

The planned online layer will add player identities and profiles, shareable/public teams, visible game-currency balances, and invite/matchmaking player-versus-player battles. The service must be authoritative for identity, ownership, match results, and all currency changes so clients cannot award themselves tokens or money. See the [multiplayer architecture plan](docs/ONLINE_MULTIPLAYER_PLAN.md), [online client integration](docs/ONLINE_CLIENT.md), and [Supabase server notes](supabase/README.md).

**Multiplayer is an early, unverified slice.** The original schema is applied; the newer server API migration and Edge Function require deployment and two-account end-to-end testing before public use. The battle UI does not yet play server matches, and the server combat subset is intentionally not the full game's combat rules. No real-money payments or purchase flow are part of the current scope.

Supabase migration version `20261206181237` created seven public tables; follow-up migration `20261206181541` added four foreign-key indexes. All seven tables have row-level security enabled and are currently empty. See [Supabase schema setup](supabase/README.md) for the table access model and post-migration diagnostics.

## Repository checks

```bash
npm run check
```

The check validates local HTML/CSS asset references and parses JavaScript with Node.js. GitHub Actions runs the same check for pushes and pull requests. No npm packages are required.

## Project map

```text
.
├── index.html                 # Game shell and ordered script loading
├── styles.css                 # Layout, themes, and responsive styling
├── scripts/                   # Gameplay, data dictionaries, and bundled libraries
│   └── PR/                    # Additional features and update checker
├── img/                       # Game artwork and other visual assets
├── font/                      # Bundled typefaces
├── docs/                      # Architecture, data, licensing, and online-game plan
├── supabase/                  # Versioned database migrations and setup notes
└── .github/                   # CI and issue/PR templates
```

Read [Architecture](docs/ARCHITECTURE.md), [Save data and privacy](docs/DATA_AND_PRIVACY.md), [Licensing and asset attribution](docs/LICENSING.md), and [Supabase schema setup](supabase/README.md). Contributor guidance is in [CONTRIBUTING.md](CONTRIBUTING.md).

## Save data

Progress is currently kept in browser `localStorage` under the `gameData` key. Use the in-game **Settings → Export Data** option to back up progress before clearing browser data or moving to another device. The planned multiplayer account system is not yet connected to local saves; do not assume an online backup or synchronization exists. See [Save data and privacy](docs/DATA_AND_PRIVACY.md).

## License and ownership

No blanket open-source license is granted for the original game or its artwork by this repository. Third-party components retain their own licenses, and Pokémon-related content is owned by its respective rights holders. Read [docs/LICENSING.md](docs/LICENSING.md) before using or redistributing any part of the project.
