# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Novacronos/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Novacronos/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Launch Radar (model **radar-4**): ranks 197 pre-token DeFi protocols
by implied token value from a sealed DefiLlama snapshot of 758 protocols,
with a fitted model — size-curve valuation blended with category multiples,
logistic token odds (held-out AUC 0.780, Brier 0.189), bootstrap rank bands,
farm/watch/skip verdicts against costed plans — plus per-protocol score
breakdowns and a sortable/filterable dashboard with scatter and heatmap
insights. All 758 protocols are accounted for by stated reason.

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

## How to read the board

- **Rank** is by implied token value, descending. The detail drawer shows
  each rank's bootstrap band: overlapping bands mean the order between
  those protocols is genuinely uncertain, not a modelling error.
- **Token odds** is a fitted probability that a protocol like this
  records a token, held-out AUC 0.780. It is a propensity, not a date.
- **Verdict** compares odds and score against the farm plan's estimated
  cost: farm, watch, or skip. Filter the board by verdict to see only
  the actionable rows.
- **Δ vs radar-3** shows movement from the previous submitted model, so
  the effect of fitting (rather than weighting by hand) is visible row
  by row instead of asserted.
- **★** marks the house watchlist, covered in full on the board.
- **Implied value** assumes the protocol's record stays as it is. It is
  the model's claim from the snapshot's own figures, never a promise
  that a token launches or that farming pays.
- **Farm cost** in the detail drawer is the estimated all-in cost of
  the stated 90-day plan at its tier, gas included. Compare it with
  the verdict before committing capital; the exit rule in every plan
  caps the loss if nothing launches.
- **Flags** under the reason line state every discount and every
  missing input the row carries. A flagged row is not a worse row; it
  is a row whose uncertainty is named instead of hidden.

## Layout

- `lib/model.ts` — the fitted model, calibration, bootstrap, farm plans
- `lib/previous.ts` — previous model (radar-3) ranks, display-only delta
- `dashboard/` — static page (index.html, app.css, app.js), no network
- `screenshots/` — board, detail, filtered and insights views
- `vendor/makefun-board.ts` — make.fun dossier library (byte copy)
- `METHODOLOGY.md` — formula, weights, edge cases, validation, limits
