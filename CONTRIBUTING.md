# Contributing

Thanks for considering a contribution. The project is currently a dependency-free static web game; small, focused changes that preserve the existing browser-first setup are easiest to review.

## Before you start

- Check the existing menus, data dictionaries, and script-loading order before changing behavior.
- For significant gameplay or data-format changes, open an issue or discuss the proposal with the maintainers first.
- Do not include personal save exports, credentials, private data, or assets without clear permission to redistribute them.

## Development setup

1. Install Python 3.9+ and Node.js 18+.
2. Start a local server from the repository root:
   ```bash
   python3 -m http.server 8000
   ```
3. Open <http://localhost:8000> and test the affected feature in a browser.
4. Run the repository checks:
   ```bash
   npm run check
   ```

No `npm install` step is needed. The scripts in `index.html` are classic browser scripts and depend on their current load order; see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Change guidelines

- Keep pull requests focused and explain why the change is needed.
- Preserve existing save data where possible. If a save migration is necessary, explain how old saves are handled and test with a backup.
- Add/update documentation when behavior, setup, save data, or asset provenance changes.
- Keep accessibility and mobile/touch interaction in mind.
- Avoid introducing a framework, build pipeline, or dependency unless the change clearly justifies the maintenance cost.
- Keep third-party license notices intact and record provenance for new assets. See [docs/LICENSING.md](docs/LICENSING.md).
- Use clear, descriptive commit messages; do not reformat unrelated legacy files.

## Pull request checklist

- [ ] `npm run check` passes.
- [ ] I tested the changed behavior locally in a modern browser.
- [ ] I considered existing saves and documented any migration or compatibility impact.
- [ ] New assets are authorized for redistribution and their source/license is documented.
- [ ] The PR describes user-visible changes and known limitations.
