# Save data and privacy

## Where progress is stored

The game serializes progress to the browser's `localStorage` using the key `gameData`. It includes game state such as the roster, inventory, settings, shop stock, and area progress. Browser storage is local to the browser profile and origin: it does not automatically sync between devices or browsers, and it can be lost when site data is cleared or browser storage is evicted.

Use **Settings → Export Data** to download a backup. **Settings → Import Data** replaces the current stored save and reloads the game. Keep backups somewhere private and import only files you trust. Imported JSON is parsed and applied to the game state; a malformed or unexpected backup can fail to load correctly. Export a current backup before importing or wiping data.

## Network activity

The optional bundled update checker in `scripts/PR/updateCheck.js` requests the latest commit metadata from GitHub's public API (`api.github.com`) and repeats the check about every five minutes while the page is open. The request is for release/update metadata; the code does not send the save payload in this request. Network access is not required for ordinary gameplay, but the update notification will not work offline.

Third-party assets, fonts, or code may have their own terms and behavior; check their notices and provenance before redistribution.

## Privacy expectations

This repository does not include a game backend or account system. Browser storage should not be treated as an encrypted vault. Avoid using shared devices for private save data, and delete exported backup files when no longer needed.
