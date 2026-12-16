# AEMET Card

> ⚠️ Work in progress — placeholder stage.

AEMET weather card for Home Assistant, intended as an integration for the
HACS marketplace (default repository).

## Status

Placeholder stage: the card renders a placeholder image while the real AEMET
forecast UI is being designed. No entity data is consumed yet.

## Install (once ready)

1. HACS → ⋮ → **Custom repositories** → add
   `https://github.com/Tarrerator/ha-aemet` (category: *Plugin*).
2. Install **AEMET Card**.
3. Add the card to a dashboard:

```yaml
type: custom:aemet-card
```

## Repository layout

| File | Purpose |
|------|---------|
| `aemet-card.js` | The card (single file, no build step) |
| `hacs.json` | HACS metadata (`filename`, `render_readme`) |
| `image.png` | Placeholder / social preview image |

## Development

The card is plain JS, no bundler. Edit `aemet-card.js`, push, and reload the
dashboard. Releases are tagged `vX.Y.Z` and carry `aemet-card.js` as the
installable asset.

## License

MIT
