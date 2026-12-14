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

## Questions a first reader usually asks

**Why 197 rows and not a round 198 or 200?** Because 197 is the count
of protocols that pass the eligibility rules in this snapshot. Padding
the board to a round number would mean either inventing a candidate
or quietly readmitting an excluded one; both are worse than an odd
number with a stated reason. The accounting in the dashboard header
shows where every one of the 758 protocols went.

**Why does a bigger protocol sometimes rank below a smaller one?**
Two fitted effects push that way. Market cap grows more slowly than
TVL in the calibration set (slope 0.52 in log-log space), so each
extra TVL dollar is worth less than the last. And launch odds peak in
the mid-cap band: very small protocols rarely launch, very large ones
often already have. A $150M protocol with 80% odds can therefore
carry more implied token value than a $600M protocol at 30% odds.

**What should I actually do with a "farm" verdict?** Treat it as a
shortlist, not an instruction. Read the row's flags first, check the
rank band width, then read the farm plan's cost and exit rule. If the
band is wide, the honest summary is "somewhere in this range", and
position sizing should respect that. If the plan's cost is large
relative to the implied value, the verdict arithmetic already knows
— but it does not know your gas price, your tax situation, or your
alternative uses for the capital.

**How often should this be rerun?** Whenever a new snapshot lands.
Every fitted quantity — size curve, category medians, odds, AUC — is
re-estimated from the snapshot itself, so a fresh run is a fresh
model, not a refresh of stale parameters. Comparing two runs' boards
row by row (the delta column does this against radar-3) is the
fastest way to see which protocols are genuinely moving.

**What is deliberately not in the model?** Fees, revenue, token
price momentum and social signals, because the sealed snapshot does
not contain them. Adding invented proxies for missing data would
make the board look richer while making it less honest. Where the
snapshot is silent, the model says so and scores neutrally with a
flag, rather than filling the gap with a confident guess.

## Evidence at a glance

| Claim | Number | Where to check |
| --- | --- | --- |
| Protocols accounted for | 758 (416 live-token, 197 candidates, 145 excluded by stated reason) | dashboard header, `data.js` counts |
| Watchlist coverage | 40 / 40 | board rows flagged watchlist |
| Token-odds accuracy | held-out AUC 0.780, Brier 0.189 | METHODOLOGY.md, validation section |
| Size-curve fit | slope 0.52, R² 0.19, n=128 live protocols | METHODOLOGY.md, calibration |
| Rank stability | median top-40 bootstrap band 3.5 ranks | per-row p10–p90 bands |
| Verdict split | 47 farm / 68 watch / 82 skip | board verdict column |
| Determinism | two runs on the same snapshot produce identical output | rerun and diff `board.json` |

If a number on the dashboard ever disagrees with this table, the
dashboard is wrong by construction — both read the same `data.js`
the model wrote, and the table was computed from that file.
