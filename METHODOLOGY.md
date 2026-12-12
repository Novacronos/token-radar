# Methodology — radar-3

Token Launch Radar ranks pre-token DeFi protocols by the value a token
would carry if the protocol's record stayed as it is, and shows how to
farm each one before any launch. Everything derives from the sealed
DefiLlama snapshot (758 protocols, ten fields each: slug, name, category,
chains, TVL, seven-day TVL change, market cap, listing date, gecko id,
symbol). The snapshot carries no fees, revenue, volume or price history,
so the model is built only from what is actually there — inventing inputs
the data does not contain would be the fastest way to look precise and be
wrong.

## Who is on the board

- **Calibration set (never board rows):** 128 protocols that already
  record a trading token with a market cap. Their live mcap/TVL multiples
  price the board. The dashboard keeps them in a separate tab so traded
  and pre-token protocols are never mixed.
- **Excluded as non-launches:** exchanges (CEX), bridges (Bridge,
  Canonical Bridge, Cross Chain Bridge), liquid staking/restaking and
  restaked-BTC products, plus name patterns for wrapped/staked products,
  exchange-prefixed products and versioned pools. Their TVL is reserves
  or locked collateral, not a future token's user base.
- **Board:** the remaining 197 launch candidates, which include all 40
  house-watchlist protocols (TVL ≥ $50M, no token recorded). The
  watchlist is a floor, never the whole board.

## The five components

| Component | Weight | Definition |
| --- | --- | --- |
| Valuation | 30% | log-TVL scale percentile; dollar base = TVL × category multiple |
| Growth | 30% | seven-day TVL change, winsorized at p2/p98, rank-percentile |
| Longevity | 20% | days tracked with no token recorded, capped at 4 years |
| Reach | 10% | log chain-count percentile |
| Category tailwind | 10% | leave-one-out median seven-day growth of the category |

Weights are set from first principles, not tuned to this snapshot: a
launch token's value follows the size of the base it governs and whether
that base is growing (30/30); a long pre-token record both proves the
protocol and lengthens the farming window (20); reach and sector momentum
break ties (10/10). Every component is rank-percentile normalised — never
raw min-max — so outliers cannot bend the board: the raw data contains a
+4,448% weekly print, and winsorizing plus percentiles keep it one data
point among 197.

**Category multiple.** Median mcap/TVL of live tokens in the same
category, shrunk toward the global median (0.21x) with prior weight 8 and
clamped to [0.03x, 1.50x]. A category with two live tokens therefore
prices near the global median instead of inventing a multiple; the
dashboard's methodology tab prints the calibration table.

**Implied value** = TVL × category multiple × growth adjustment
(clamped 0.70–1.60) × age adjustment (0.85–1.15) × category discount ×
(0.6 + 0.8 × composite score). Rows sort by implied value descending;
ranks are 1..197 in that order. Each row carries its component breakdown
and a one-sentence reason naming its two strongest components.

## Edge cases, stated

- **Double-counted TVL** (risk curators, onchain capital allocators,
  yield aggregators — the same dollars sit in their vaults and in the
  underlying protocol) is discounted ×0.70–×0.80 and flagged on the row.
- **Missing growth or listing date** scores at the neutral percentile and
  is flagged, never silently zeroed.
- **"No token recorded"** is DefiLlama's record, not proof a token does
  not exist; the board says exactly that.
- **Stablecoin/CDP issuers** stay on the board (a governance token is a
  real possibility) but their category multiple is calibrated from live
  CDP tokens, not from the stablecoin supply.

## Validation, honestly

Spearman correlation between the composite score computed *without* the
growth component and realised seven-day growth is **−0.097** over 197
candidates. In this sealed week the median candidate shrank (−3.8%) and
only 28% grew; large, old protocols shrank with the market. That is
reported rather than hidden, and it is why the weights were not tuned to
this snapshot: fitting them to one down week would be overfitting, and
the next snapshot would punish it. The check's job is to catch a model
that is anti-predictive by construction; a small negative correlation in
a broad drawdown, with growth itself carrying 30% of the live score, is
the honest reading.

## Three insights from this snapshot

1. **Curators hold the pre-token crown.** 12 of the top 40 are Risk
   Curators and they take the whole podium (Sentora, Steakhouse,
   Gauntlet), even after the ×0.70 double-count discount. The
   vault-curation layer is where unlaunched token value concentrates.
2. **A down week separates signal from size.** Only 28% of candidates
   grew TVL and just three protocols score 80+ (Gauntlet, Upshift, CIAN
   Yield Layer). Growth is the scarcest component on the board.
3. **43% of the value sits below the floor.** The watchlist carries 57%
   of the board's $7.00B implied value; the rest is below $50M TVL,
   where farming competition is thinnest.

## Limits

One sealed week, ten fields. No fees or revenue means quality is proxied
by longevity, reach and category behaviour. Implied value assumes the
record stays as it is; it does not predict whether or when a token
launches, and it is this entry's claim, never make.fun's.
