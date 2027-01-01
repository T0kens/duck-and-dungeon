# Duck&Dungeon

An Owlbear Rodeo extension for Initiative tracking, Turn Indication, Conditions, Death Saves, and on-token Combat Stats.

Forked and separated from Combat Turn Indicator Beta (`0.9.54-beta.1`) into its own independent namespace (`com.duck-and-dungeon/...`) so it will not collide with the original extension in the same room.

Version: **0.1.0**.

## Features

- **Initiative Tracker** popover with decimal initiative values, drag-and-drop reordering, explicit sort, round editing/reset, previous/next turn, and camera focus.
- **Your Turn Card** overlay with active token portrait, conditions, HP bar, THP/AC/Height badges, Death Saves status, collapse toggle, and End Turn action.
- **Active Turn Marker** rendered as local corner brackets around the active token.
- **Manage Conditions** modal with 15 standard D&D 5e conditions, custom conditions, color/emoji customization, search, and token badges.
- **Manage Combat Stats** embedded context menu for HP, Max HP, THP, AC, Height (ft), signed Damage/Heal adjustments, Death Saves roller, player HP visibility toggle, and player editing permission toggle.
- **On-token Stat Display** rendered locally (non-interactive) with HP label and Height / THP / AC badges.

## Development

```bash
npm install
npm run dev
```

Register `http://localhost:5173/manifest.json` as a custom extension in Owlbear Rodeo for local development.

## Test and build

```bash
npm test
npm run build
```

The build output is written to `dist/`.

## Hosting

Hosted via GitHub Pages. Add this manifest URL in Owlbear Rodeo:

`https://t0kens.github.io/duck-and-dungeon/manifest.json`
