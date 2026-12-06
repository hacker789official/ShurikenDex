# Architecture

## Runtime model

ShurikenDex is served as a static site. The browser loads `index.html`, `styles.css`, local assets, and ordered classic JavaScript files. There is no server-side game state, database, package build, module bundler, or compile step.

## Important paths

- `index.html` — application shell, UI markup, and the authoritative JavaScript loading order at the end of the document.
- `styles.css` — layout, themes, responsive rules, animations, and asset/font references.
- `scripts/*Dictionary.js` — large game-data dictionaries for creatures, moves, items, and areas.
- `scripts/script.js`, `teams.js`, `explore.js`, `shop.js`, `dictionarySearch.js`, `tooltip.js`, `decor.js`, `save.js`, `extras.js` — the principal gameplay and interface modules.
- `scripts/PR/` — optional feature modules, including team tools and the update checker.
- `img/` and `font/` — bundled artwork, sprites, interface assets, and fonts.

## Script loading and globals

The game currently uses classic scripts and shared global state rather than ES modules. Script order in `index.html` is significant: game dictionaries and dependencies are loaded before logic that consumes them, and the `save.js`/`extras.js` scripts load near the end. When adding a script, include it explicitly in the correct position and test a clean first launch as well as a loaded save.

The shared data model includes globals such as `saved`, `team`, `item`, `shop`, `areas`, and `pkmn`. The codebase is intentionally not being reorganized into modules by repository setup alone; a broad conversion would need its own staged change and compatibility plan.

## Update check

`scripts/PR/updateCheck.js` queries the public GitHub API for the latest commit in `play-pokechill/play-pokechill.github.io` and polls periodically. This introduces a network request even though game progress itself is local. See [Save data and privacy](DATA_AND_PRIVACY.md).

## Validation

`npm run check` invokes `scripts/check_repo.py`, a dependency-free repository check that verifies local HTML/CSS asset paths and parses each JavaScript file with Node.js. GitHub Actions runs the same command. These checks are static integrity checks; they do not replace in-browser gameplay testing.
