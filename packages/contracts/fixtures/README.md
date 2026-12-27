# Manifest fixtures

Synthetic signed manifests for player tests, one for each display language. All names, notices and images are invented. The images are flat colors made for this repository.

- `<locale>.json` is the readable payload. `<locale>.jws` is the same payload signed as decision 0012 describes, with no trailing newline.
- `public-key.json` verifies every `.jws` file. The key is for tests only and must never be pinned in a release.
- `still.png` and `logo.png` are the assets the manifests reference.

All four manifests share one binding and use generations 1 to 4 in the order `pt-BR`, `en`, `es`, `fr`, so a player can import them in sequence. Their lease runs from 2027-04-01T12:00:00Z to 2027-04-05T12:00:00Z. Tests must inject a clock.

After you edit a payload, run `pnpm --filter @lumora/contracts sign-fixtures`. The private key is discarded after signing. A test that needs an invalid or different manifest should sign it with its own key.
