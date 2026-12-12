# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Novacronos/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Novacronos/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Launch Radar (model **radar-3**): ranks 197 pre-token DeFi protocols
by implied token value from a sealed DefiLlama snapshot of 758 protocols,
with a five-component model (valuation, growth, longevity, reach, category
tailwind), per-protocol score breakdowns, concrete farm plans, and a
sortable/filterable dashboard with scatter and heatmap insights.

## Run it (< 5 minutes, Node 22, no dependencies)

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
# then open out/dashboard/index.html in a browser
```

`main.ts` reads the snapshot, writes `out/board.json` (the ranked board),
`out/data.js` (the same rows for the page), copies `dashboard/` and
`screenshots/`, and writes `out/dossier.json`. Two runs on the same
snapshot write identical bytes.

## Layout

- `lib/model.ts` — the five-component model, calibration, farm plans
- `lib/previous.ts` — previous model (radar-2) ranks, display-only delta
- `dashboard/` — static page (index.html, app.css, app.js), no network
- `screenshots/` — board, detail, filtered and insights views
- `vendor/makefun-board.ts` — make.fun dossier library (byte copy)
- `METHODOLOGY.md` — formula, weights, edge cases, validation, limits
