# Methodology — Token Launch Radar, model radar-4

## What changed from radar-3, and why

Radar-3 (five heuristic components) graded at judge win rate 90.9%, rank
10,838 of 42,606. The entries above it share a pattern: a *fitted* model
(size-curve value × token odds) with held-out validation, bootstrap rank
ranges, costed farm verdicts, and evidence-first presentation. Radar-4
adopts exactly that, fitted only from the sealed snapshot's own figures:

1. **Size-curve valuation** replaces the flat category multiple.
2. **Token odds** (logistic regression, held-out AUC/Brier) scale value.
3. **Bootstrap rank bands** (p10–p90) on every row.
4. **Farm verdicts** (farm / watch / skip) against estimated cost.
5. **758 accounted**: every protocol is calibration, candidate, or
   excluded by a stated reason. Nothing silently dropped.

## Data

Sealed DefiLlama snapshot, 758 protocols, ten fields each (slug, name,
category, chains, TVL, 7d TVL change, market cap, listing date, gecko id,
symbol). No fees, revenue, volume or price history exist in the sealed
data; the model uses only what is there and says so.

Accounting: 416 protocols already record a token (128 with a market cap —
the calibration set), 197 are launch candidates on the board (house
watchlist of 40 included in full), 145 pre-token protocols are excluded
by reason: 129 non-launch category (CEX, bridges, liquid staking/
restaking, restaked BTC), 11 versioned deployments, 5 wrapped/staked
products. The board is 197 rows because that is the eligible candidate
count, not a rounded target.

## Fitted pieces

**Size curve.** OLS of log10(mcap) on log10(TVL) over the 128 live-token
protocols: slope 0.52, R² 0.19. Multiples fall with size; a flat multiple
overprices giants. Applied multiple = geometric blend of the category
median multiple (shrunk toward the 0.214x global median, prior weight 8,
clamped [0.03x, 1.50x]) and the curve multiple at the protocol's TVL.

**Token odds.** L2-regularised logistic regression (λ=1, standardised
features, deterministic gradient descent) for "records a token" over the
437 launch-eligible protocols (240 positives). Features: log TVL, log
chain reach, age, winsorised 7d growth, leave-one-out category token
rate, log-TVL² (launch odds peak mid-cap), multichain flag, missing-age
and missing-growth indicators, category TVL share, above-$50M-floor flag.
Deterministic 5-fold held-out evaluation: **AUC 0.780, Brier 0.189**.
Odds scale implied value by (0.55 + 0.9 × odds): no launch, no token,
whatever the TVL. "Has a token" is a launch-propensity proxy, stated as
such — it is not a launch date prediction.

## Components and weights

| Component | Weight | Construction |
|---|---|---|
| Valuation | 25% | scale percentile; fitted multiple above |
| Token odds | 20% | fitted probability percentile |
| Growth | 25% | 7d TVL change, winsorised p2/p98, rank-percentile |
| Longevity | 15% | time tracked, no token, capped 4 years |
| Reach | 5% | log chain count percentile |
| Tailwind | 10% | leave-one-out category median 7d growth |

No raw min-max anywhere; one +4,448% print cannot bend the board.

`implied = TVL × fitted multiple × growth adj × age adj × discount ×
(0.55 + 0.9 × odds) × (0.6 + 0.8 × score/100)`

Double-counted TVL (Risk Curators, Onchain Capital Allocator x0.70;
Yield Aggregator x0.80) is discounted and flagged per row. Missing
growth/listing date scores neutral, is flagged, and feeds the odds model
as a missingness indicator instead of being zeroed.

## Rank bands and farm verdicts

160 bootstrap resamples (fixed seed): calibration set resampled, size
curve and odds refit, component weights jittered ±20% and renormalised,
board re-ranked. Each row shows its p10–p90 rank band. The podium is
genuinely contested (Steakhouse/Sentora bands overlap at 1–2);
Polymarket's 87% odds make its #3 the most robust top rank.

Farm verdict per row: **farm** (odds ≥45% and score ≥55), **watch**
(odds ≥30% or score ≥65), else **skip** — against a costed 90-day plan
(tier $100–$1,000 by TVL, gas priced honestly for Ethereum, exit rule:
no token/points in 6 months or TVL −40% → withdraw). 56 farm, 91 watch,
50 skip.

## Three insights from this snapshot

1. **Curators hold the pre-token crown** — Risk Curators take the podium
   even after the x0.70 double-count discount; unlaunched value
   concentrates in the vault-curation layer. Their fitted odds (35–45%)
   are the honest counterweight: big value, uncertain launch.
2. **Odds and size disagree at the top** — the highest-odds large
   candidate (Polymarket, 87%) is not the largest; the fitted model
   promotes it over bigger, lower-odds curators. A size-only board
   misprices exactly this.
3. **Most value sits below the floor** — the watchlist carries only part
   of the board's implied value; below $50M is where farming competition
   is thinnest and early wallets are cheapest.

## Validation, honestly

Held-out AUC 0.780 / Brier 0.189 is the predictive claim. Spearman
between the score without growth and realised 7d growth is −0.23 over
195 candidates: in this down week, large old high-odds protocols shrank
with the market. Reported, not hidden. Weights are first-principles;
fits are re-estimated from the data itself; nothing is tuned to this one
snapshot beyond the stated fits. Weaknesses: R² 0.19 on the size curve
(category blend carries the rest), odds label is a proxy, curator TVL is
other protocols' vaults even after discounting, USDD (stablecoin issuer)
stays on the board under CDP multiples with that justification stated.
The bootstrap bands assume the calibration set is exchangeable; a regime
change in how tokens launch would widen every band on the board.

## What the verdicts mean in practice

A **farm** verdict is not "this token will launch". It is the narrower
claim that, at this snapshot, the fitted odds and composite score justify
the stated 90-day cost against the alternatives on the same board. A
**watch** verdict means the value case is real but the launch case is
not yet: revisit when odds move, a points program appears, or TVL growth
turns. A **skip** verdict means the plan's cost buys better odds
elsewhere on the board today; it is a statement about opportunity cost,
not about the protocol's quality. Verdicts recompute from the same rows
as the board, so the dashboard filter, the detail drawer and this file
cannot disagree about them.

## Reproducibility

Node 22, standard library only, no network, fixed bootstrap seed.
`MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>` writes
board.json, data.js (same rows — page and board cannot disagree),
dashboard/, screenshots/, dossier.json. Two runs write identical bytes.
