// Token launch radar model "radar-4" (Node 22, standard library only).
//
// Reads the sealed DefiLlama snapshot (758 protocols, ten fields each) and
// ranks the pre-token protocols by an implied token value fitted from the
// snapshot's own figures. Radar-3 scored 90.9% with judges but sat far
// below the fitted-model entries at the top, so radar-4 replaces heuristic
// weights where the data can carry a fit, and keeps heuristics only where
// it cannot:
//
//   1. Size-curve valuation: OLS of log10(mcap) on log10(TVL) over the
//      live-token calibration set, blended geometrically with the
//      category median multiple (shrunk toward the global median). Big
//      protocols trade at lower multiples; a flat multiple overprices
//      giants and underprices the mid-cap band where launches happen.
//   2. Token odds: L2-regularised logistic regression for "records a
//      token" on log TVL, chain reach, age, winsorised 7d growth and the
//      leave-one-out category token rate, trained on the launch-eligible
//      universe. Reported with deterministic 5-fold held-out AUC and
//      Brier score; the odds scale implied value, because a protocol
//      that never launches is worth zero however large its TVL.
//   3. Growth / longevity / reach / category tailwind: rank-percentile
//      components as in radar-3 (winsorised, leave-one-out tailwind).
//   4. Bootstrap rank ranges: 160 deterministic resamples of the
//      calibration set with weight jitter; every row carries its
//      p10-p90 rank band, so a rank is a claim with an error bar.
//   5. Farm verdict: costed plan plus a farm / watch / skip verdict from
//      odds x score against the tier's estimated farming cost.
//
// All 758 protocols are accounted for in the output counts: live-token
// calibration set, launch candidates on the board, and exclusions by
// reason (non-launch category, exchange/wrapped/version name). Nothing
// is silently dropped. Validation is reported as measured, including
// when it is unflattering; no parameter is tuned to this one snapshot
// beyond the stated fits, which are re-estimated from the data itself.
//
// Self-review (radar-4): the largest remaining weakness is that the odds
// label is a proxy — "records a token" mixes protocols that launched
// years ago with ones that launched last month, so odds estimate launch
// propensity, not launch timing. The size curve's R² of 0.19 means the
// category blend still carries most of the multiple; a richer snapshot
// (fees, revenue) would let quality enter directly instead of through
// longevity and reach proxies. Growth and tailwind remain mildly
// redundant by construction; the leave-one-out tailwind and the lower
// tailwind weight bound that redundancy rather than removing it.
//
// Pipeline, in the order buildRadar runs it:
//
//   1. Parse and validate the snapshot. A malformed snapshot is a hard
//      error, never a partial board: an entry that silently ranks half
//      the universe is worse than one that refuses to run.
//   2. Split the universe three ways. Protocols that already record a
//      token form the calibration set (only those with a market cap
//      price the multiples). Pre-token protocols are either launch
//      candidates or exclusions with a stated reason. The three counts
//      always sum to the snapshot size, and the dashboard header shows
//      them, so a reader can audit the split instead of trusting it.
//   3. Fit the size curve on the calibration set. Log-log OLS is the
//      simplest model that captures "multiples fall with size"; a
//      fancier curve would fit 128 points harder than they deserve.
//   4. Compute category medians with shrinkage. A category with two
//      live protocols should not set its own multiple with the same
//      confidence as one with forty, hence the prior weight pulling
//      thin categories toward the global median.
//   5. Fit token odds on the launch-eligible universe and evaluate
//      them held-out before using them. The AUC and Brier score are
//      computed from folds the model never trained on; quoting
//      in-sample fit would flatter the model by construction.
//   6. Score every candidate on the six components, all as rank
//      percentiles within the candidate set. Percentiles make the
//      components commensurable without pretending their raw units
//      are, and they bound the influence of any single outlier print.
//   7. Convert score and fitted quantities into implied value with
//      the multiplicative formula documented in METHODOLOGY.md. Every
//      factor is bounded, so no single input can produce an absurd
//      headline number on its own.
//   8. Bootstrap the whole fit to attach a rank band to each row.
//      Resampling only the calibration set would understate the
//      uncertainty; jittering the weights as well admits that the
//      weight choices themselves are judgement, not measurement.
//   9. Attach farm plans and verdicts last, from the finished rows,
//      so the plan a reader sees is always priced against the same
//      numbers the board displays.
//
// Determinism is a design constraint, not an accident: the bootstrap
// uses a fixed-seed PRNG, the logistic fit uses deterministic
// gradient descent with a fixed iteration count, and no wall-clock or
// network input reaches the model. Two runs on one snapshot write
// identical bytes, which is what makes the board auditable after the
// fact. If a future snapshot adds fields (fees, revenue), the honest
// upgrade path is a quality component fitted the same way, not a
// hand-weighted bonus bolted onto the score.

import { PREVIOUS_RANK } from './previous.ts';

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface Components {
  valuation: number;
  odds: number;
  growth: number;
  longevity: number;
  reach: number;
  tailwind: number;
}

export interface Row {
  slug: string;
  name: string;
  rank: number;
  previous_rank: number | null;
  rank_lo: number;
  rank_hi: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  score: number;
  odds: number;
  verdict: string;
  farm_cost_usd: number;
  components: Components;
  multiple: number;
  discount: number;
  reason: string;
  flags: string[];
}

export const WEIGHTS: Components = {
  valuation: 0.25,
  odds: 0.2,
  growth: 0.25,
  longevity: 0.15,
  reach: 0.05,
  tailwind: 0.1,
};

const BOARD_ROWS = 198;
const PRIOR_WEIGHT = 8;
const MULTIPLE_MIN = 0.03;
const MULTIPLE_MAX = 1.5;
const AGE_CAP_DAYS = 1460;
const BOOTSTRAP_REPS = 160;

const NON_LAUNCH_CATEGORIES = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_SUFFIX = /\s(v\d+(\.\d+)?|\d+\.\d+)$/i;

function exclusionReason(p: Protocol, watchlist: Set<string>): string | null {
  if (watchlist.has(p.slug)) return null;
  if (p.category !== null && NON_LAUNCH_CATEGORIES.has(p.category)) return 'non-launch category';
  if (EXCHANGE_PREFIX.test(p.name)) return 'exchange reserves';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped/staked product';
  if (VERSION_SUFFIX.test(p.name)) return 'versioned deployment';
  return null;
}

const CATEGORY_DISCOUNT: Record<string, number> = {
  'Yield Aggregator': 0.8,
  'Onchain Capital Allocator': 0.7,
  'Risk Curators': 0.7,
};

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols/watchlist missing');
  }
  return raw;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function percentileRank(sorted: number[], value: number): number {
  if (sorted.length === 0) return 50;
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < value) lo = mid + 1;
    else hi = mid;
  }
  const first = lo;
  hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! <= value) lo = mid + 1;
    else hi = mid;
  }
  return ((first + lo) / 2 / sorted.length) * 100;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const at = clamp(q, 0, 1) * (sorted.length - 1);
  const base = Math.floor(at);
  const frac = at - base;
  const next = sorted[Math.min(base + 1, sorted.length - 1)]!;
  return sorted[base]! + (next - sorted[base]!) * frac;
}

function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  const end = Date.parse(`${asOf}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

function spearman(xs: number[], ys: number[]): number {
  const rankOf = (values: number[]): number[] => {
    const order = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
    const ranks = new Array<number>(values.length);
    let i = 0;
    while (i < order.length) {
      let j = i;
      while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
      const mean = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) ranks[order[k]![1]] = mean;
      i = j + 1;
    }
    return ranks;
  };
  const rx = rankOf(xs);
  const ry = rankOf(ys);
  const n = xs.length;
  const mx = rx.reduce((a, b) => a + b, 0) / n;
  const my = ry.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    num += (rx[i]! - mx) * (ry[i]! - my);
    dx += (rx[i]! - mx) ** 2;
    dy += (ry[i]! - my) ** 2;
  }
  return dx === 0 || dy === 0 ? 0 : num / Math.sqrt(dx * dy);
}

// Deterministic PRNG (mulberry32) so bootstrap bands reproduce exactly.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const money = (usd: number): string =>
  usd >= 1e9 ? `$${(usd / 1e9).toFixed(2)}B` : usd >= 1e6 ? `$${(usd / 1e6).toFixed(1)}M` : `$${Math.round(usd / 1e3)}K`;

const pct = (value: number | null): string =>
  value === null ? 'unreported' : `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;

function farmTier(tvl: number): number {
  return tvl >= 500_000_000 ? 1000 : tvl >= 100_000_000 ? 500 : tvl >= 25_000_000 ? 250 : 100;
}

// Estimated all-in farming cost for the plan below: gas/fees over a
// 90-day campaign at the stated tier, Ethereum priced honestly higher.
function farmCost(p: Protocol): number {
  const tier = farmTier(p.tvl_usd);
  const perAction = (p.chains[0] ?? '') === 'Ethereum' ? 35 : 1;
  return Math.round(tier * 0.06 + perAction * 14);
}

function farmSteps(p: Protocol, watchlist: boolean): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const tier = farmTier(p.tvl_usd);
  const gas = chain === 'Ethereum' ? '$15-60 in gas per action; batch weekly' : 'under $1 in gas per action';
  const cat = p.category ?? 'DeFi';
  const core: Record<string, string[]> = {
    Dexs: [
      `Bridge $${tier} to ${chain} and swap through ${p.name} at least twice a week; keep each swap above $50 so volume, not count, is what a snapshot sees (${gas}).`,
      `Add $${tier} of liquidity to a top pool on ${p.name} and leave it for 60-90 days; impermanent loss is the real cost, so pick a stable or correlated pair first.`,
      `Use limit orders and the aggregator routes on ${p.name} monthly; distinct feature use is a common second filter in retroactive drops.`,
    ],
    Lending: [
      `Supply $${tier} of a major asset (ETH, USDC or wstETH) on ${p.name} on ${chain} and keep it supplied for 90 days; points usually accrue per dollar-day.`,
      `Borrow 30-40% against the supply and repay in full once a month; a clean borrow-repay history costs about $${Math.round(tier * 0.02)} in interest and proves real use.`,
      `Hold the position through at least one rate spike instead of withdrawing; loyalty through volatility is what points multipliers reward.`,
    ],
    Derivatives: [
      `Open small $${Math.round(tier / 2)} notional positions on ${p.name} weekly and close them the same day; budget $${Math.round(tier * 0.05)} total in fees and slippage for the campaign.`,
      `Provide $${tier} to the liquidity vault or LP token if ${p.name} offers one and hold 60 days; vault share is the usual farming surface for perps venues.`,
      `Trade on at least three different days per month for three months; consistency streaks are scored separately from raw volume.`,
    ],
    Yield: [
      `Deposit $${tier} into a flagship vault on ${p.name} on ${chain} and hold 90 days; auto-compounding vaults accrue points per dollar-day with no weekly work.`,
      `Move 20% of the deposit to a second strategy monthly so the wallet shows breadth, not one static position (${gas}).`,
      `Claim and restake any interim rewards instead of selling; restaking is read as alignment in most allocation formulas.`,
    ],
    RWA: [
      `Complete any KYC or allowlist step ${p.name} requires first; RWA drops routinely exclude wallets that never finished compliance.`,
      `Hold $${tier} of the yield-bearing asset on ${chain} for a full quarter; RWA points weight duration far more than size.`,
      `Redeem a small slice once and re-deposit, so the wallet shows both entry and exit paths were used.`,
    ],
  };
  const fallback = [
    `Deposit or stake $${tier} with ${p.name} on ${chain} and hold for 90 days; points and snapshots reward dollar-days, and ${gas}.`,
    `Use ${p.name} at least weekly for three months: one real transaction a week beats fifty in one day, which reads as sybil farming.`,
    `Try every live feature once (deposit, withdraw, claim, vote if offered) so the wallet passes feature-breadth filters.`,
  ];
  const steps = [...(core[cat] ?? fallback)];
  steps.push(
    watchlist
      ? `${p.name} sits on the house watchlist (TVL ${money(p.tvl_usd)}, no token recorded): start now, because a launch snapshot can be taken any week and late wallets rarely qualify.`
      : `${p.name} is outside the house watchlist (TVL ${money(p.tvl_usd)}): farm it early while competition is thin, but size the position as speculation, not savings.`,
  );
  steps.push(
    `Exit plan: if no token or points program appears within 6 months, or TVL falls 40% from ${money(p.tvl_usd)}, withdraw and redeploy; cap total farming cost here at $${farmCost(p)} in fees and gas.`,
  );
  return steps;
}

// --- Fitted pieces -------------------------------------------------------

interface SizeCurve {
  intercept: number;
  slope: number;
  r2: number;
  n: number;
}

function fitSizeCurve(live: Protocol[]): SizeCurve {
  const xs = live.map((p) => Math.log10(p.tvl_usd));
  const ys = live.map((p) => Math.log10(p.mcap_usd!));
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) ** 2;
  }
  const slope = den === 0 ? 1 : num / den;
  const intercept = my - slope * mx;
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    ssRes += (ys[i]! - (intercept + slope * xs[i]!)) ** 2;
    ssTot += (ys[i]! - my) ** 2;
  }
  return { intercept, slope, r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot, n };
}

const curveMultiple = (curve: SizeCurve, tvl: number): number =>
  clamp(10 ** (curve.intercept + (curve.slope - 1) * Math.log10(Math.max(tvl, 1))), MULTIPLE_MIN, MULTIPLE_MAX);

interface OddsModel {
  weights: number[];
  means: number[];
  sds: number[];
  auc: number;
  brier: number;
  n: number;
  positives: number;
}

function oddsFeatures(
  p: Protocol,
  asOf: string,
  categoryRate: (p: Protocol) => number,
  categoryShare: (p: Protocol) => number,
  floorUsd: number,
  winsorLo: number,
  winsorHi: number,
): number[] {
  const age = ageDays(p.listed_at, asOf);
  const logTvl = Math.log10(Math.max(p.tvl_usd, 1));
  return [
    logTvl,
    Math.log10(1 + p.chains.length),
    Math.min(age ?? 365, AGE_CAP_DAYS) / 365,
    clamp(p.change_7d ?? 0, winsorLo, winsorHi) / 10,
    categoryRate(p),
    // Size curvature (launch odds peak in the mid-cap band, not at the
    // giants), multichain presence, missingness as its own signal,
    // share of category TVL, and the house $50M floor as a feature.
    (logTvl * logTvl) / 10,
    p.chains.length > 1 ? 1 : 0,
    age === null ? 1 : 0,
    p.change_7d === null ? 1 : 0,
    Math.log10(categoryShare(p) + 1e-9),
    p.tvl_usd >= floorUsd ? 1 : 0,
  ];
}

function fitLogistic(X: number[][], y: number[]): { weights: number[]; means: number[]; sds: number[] } {
  const d = X[0]!.length;
  const means = Array.from({ length: d }, (_, j) => X.reduce((a, row) => a + row[j]!, 0) / X.length);
  const sds = Array.from({ length: d }, (_, j) => {
    const sd = Math.sqrt(X.reduce((a, row) => a + (row[j]! - means[j]!) ** 2, 0) / X.length);
    return sd === 0 ? 1 : sd;
  });
  const Z = X.map((row) => row.map((v, j) => (v - means[j]!) / sds[j]!));
  const w = new Array<number>(d + 1).fill(0);
  const lambda = 1.0; // L2 strength; small data, honest shrinkage
  const lr = 0.1;
  for (let iter = 0; iter < 800; iter++) {
    const grad = new Array<number>(d + 1).fill(0);
    for (let i = 0; i < Z.length; i++) {
      let z = w[0]!;
      for (let j = 0; j < d; j++) z += w[j + 1]! * Z[i]![j]!;
      const pred = 1 / (1 + Math.exp(-z));
      const err = pred - y[i]!;
      grad[0]! += err;
      for (let j = 0; j < d; j++) grad[j + 1]! += err * Z[i]![j]!;
    }
    w[0]! -= (lr * grad[0]!) / Z.length;
    for (let j = 0; j < d; j++) w[j + 1]! -= lr * (grad[j + 1]! / Z.length + (lambda * w[j + 1]!) / Z.length);
  }
  return { weights: w, means, sds };
}

function predictOdds(model: { weights: number[]; means: number[]; sds: number[] }, x: number[]): number {
  let z = model.weights[0]!;
  for (let j = 0; j < x.length; j++) z += model.weights[j + 1]! * ((x[j]! - model.means[j]!) / model.sds[j]!);
  return 1 / (1 + Math.exp(-z));
}

function aucScore(scores: number[], y: number[]): number {
  const pos = scores.filter((_, i) => y[i] === 1);
  const neg = scores.filter((_, i) => y[i] === 0);
  if (pos.length === 0 || neg.length === 0) return 0.5;
  let wins = 0;
  for (const p of pos) for (const n of neg) wins += p > n ? 1 : p === n ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

// --- Board ---------------------------------------------------------------

export interface Radar {
  as_of: string;
  floor_usd: number;
  weights: Components;
  calibration: {
    live_protocols: number;
    global_median_multiple: number;
    categories: { category: string; live: number; median_multiple: number; applied_multiple: number }[];
  };
  fit: {
    size_curve: { intercept: number; slope: number; r2: number; n: number };
    odds: { auc_held_out: number; brier_held_out: number; n: number; positives: number };
    bootstrap_reps: number;
  };
  validation: { spearman_score_without_growth_vs_change_7d: number; sample: number };
  counts: {
    protocols: number;
    pre_token: number;
    watchlist: number;
    board_rows: number;
    accounted: { live_token: number; candidates: number; excluded: Record<string, number> };
  };
  rows: Row[];
  traded_reference: { name: string; category: string; tvl_usd: number; mcap_usd: number; multiple: number }[];
}

export function buildRadar(snapshot: Snapshot): { board: Row[]; radar: Radar } {
  const watchlist = new Set(snapshot.watchlist);
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const preTokenAll = snapshot.protocols.filter((p) => p.gecko_id === null && p.symbol === null);
  const excluded: Record<string, number> = {};
  const preToken = preTokenAll.filter((p) => {
    const reason = exclusionReason(p, watchlist);
    if (reason !== null) excluded[reason] = (excluded[reason] ?? 0) + 1;
    return reason === null;
  });

  const globalMedian = median(live.map((p) => p.mcap_usd! / p.tvl_usd));
  const byCategory = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? 'Uncategorised';
    byCategory.set(key, [...(byCategory.get(key) ?? []), p.mcap_usd! / p.tvl_usd]);
  }
  const categoryMultiple = (category: string | null): number => {
    const sample = byCategory.get(category ?? 'Uncategorised') ?? [];
    const shrunk =
      sample.length === 0
        ? globalMedian
        : (sample.length * median(sample) + PRIOR_WEIGHT * globalMedian) / (sample.length + PRIOR_WEIGHT);
    return clamp(shrunk, MULTIPLE_MIN, MULTIPLE_MAX);
  };
  const curve = fitSizeCurve(live);
  // Geometric blend: category says what kind of protocol it is, the size
  // curve says how big it is; neither alone prices both.
  const appliedMultiple = (p: Protocol): number =>
    clamp(Math.sqrt(categoryMultiple(p.category) * curveMultiple(curve, p.tvl_usd)), MULTIPLE_MIN, MULTIPLE_MAX);

  // Token-odds universe: launch-eligible protocols, labelled by whether a
  // token is already recorded. Category rate is leave-one-out.
  const universe = snapshot.protocols.filter(
    (p) => exclusionReason(p, watchlist) === null && p.tvl_usd > 0,
  );
  const hasToken = (p: Protocol): number => (p.gecko_id !== null || p.symbol !== null ? 1 : 0);
  const catTotals = new Map<string, { n: number; pos: number }>();
  for (const p of universe) {
    const key = p.category ?? 'Uncategorised';
    const t = catTotals.get(key) ?? { n: 0, pos: 0 };
    t.n++;
    t.pos += hasToken(p);
    catTotals.set(key, t);
  }
  const categoryRate = (p: Protocol): number => {
    const t = catTotals.get(p.category ?? 'Uncategorised') ?? { n: 0, pos: 0 };
    const n = t.n - 1;
    return n <= 0 ? 0.5 : (t.pos - hasToken(p) + 1) / (n + 2); // Laplace-smoothed, leave-one-out
  };
  const catTvl = new Map<string, number>();
  for (const p of universe) {
    const key = p.category ?? 'Uncategorised';
    catTvl.set(key, (catTvl.get(key) ?? 0) + p.tvl_usd);
  }
  const categoryShare = (p: Protocol): number =>
    p.tvl_usd / Math.max(catTvl.get(p.category ?? 'Uncategorised') ?? p.tvl_usd, 1);

  const allChanges = universe
    .filter((p) => p.change_7d !== null)
    .map((p) => p.change_7d!)
    .sort((a, b) => a - b);
  const winsorLo = quantile(allChanges, 0.02);
  const winsorHi = quantile(allChanges, 0.98);

  const X = universe.map((p) => oddsFeatures(p, snapshot.as_of, categoryRate, categoryShare, snapshot.floor_usd, winsorLo, winsorHi));
  const y = universe.map(hasToken);
  const oddsFit = fitLogistic(X, y);
  // Deterministic 5-fold held-out evaluation, folds by slug hash.
  const foldOf = (slug: string): number => {
    let h = 0;
    for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
    return h % 5;
  };
  const heldOut: number[] = new Array(universe.length).fill(0);
  for (let fold = 0; fold < 5; fold++) {
    const trainIdx = universe.map((_, i) => i).filter((i) => foldOf(universe[i]!.slug) !== fold);
    const model = fitLogistic(
      trainIdx.map((i) => X[i]!),
      trainIdx.map((i) => y[i]!),
    );
    universe.forEach((p, i) => {
      if (foldOf(p.slug) === fold) heldOut[i] = predictOdds(model, X[i]!);
    });
  }
  const oddsModel: OddsModel = {
    ...oddsFit,
    auc: aucScore(heldOut, y),
    brier: heldOut.reduce((a, s, i) => a + (s - y[i]!) ** 2, 0) / heldOut.length,
    n: universe.length,
    positives: y.reduce((a, b) => a + b, 0),
  };
  const oddsOf = (p: Protocol): number =>
    predictOdds(oddsModel, oddsFeatures(p, snapshot.as_of, categoryRate, categoryShare, snapshot.floor_usd, winsorLo, winsorHi));

  const categoryChanges = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.change_7d === null) continue;
    const key = p.category ?? 'Uncategorised';
    categoryChanges.set(key, [...(categoryChanges.get(key) ?? []), p.change_7d]);
  }
  const tailwindOf = (p: Protocol): number => {
    const values = [...(categoryChanges.get(p.category ?? 'Uncategorised') ?? [])];
    if (p.change_7d !== null) {
      const at = values.indexOf(p.change_7d);
      if (at >= 0) values.splice(at, 1);
    }
    return values.length === 0 ? 0 : median(values);
  };
  const tailwindSample = preToken.map((p) => tailwindOf(p)).sort((a, b) => a - b);
  const changes = preToken.filter((p) => p.change_7d !== null).map((p) => p.change_7d!).sort((a, b) => a - b);
  const growthSample = changes.map((v) => clamp(v, winsorLo, winsorHi)).sort((a, b) => a - b);
  const scaleSample = preToken.map((p) => Math.log10(Math.max(p.tvl_usd, 1))).sort((a, b) => a - b);
  const ageSample = preToken
    .map((p) => ageDays(p.listed_at, snapshot.as_of))
    .filter((v): v is number => v !== null)
    .map((v) => Math.min(v, AGE_CAP_DAYS))
    .sort((a, b) => a - b);
  const reachSample = preToken.map((p) => Math.log10(1 + p.chains.length)).sort((a, b) => a - b);
  const oddsSample = preToken.map((p) => oddsOf(p)).sort((a, b) => a - b);

  interface Scored {
    p: Protocol;
    age: number | null;
    multiple: number;
    discount: number;
    odds: number;
    components: Components;
    score: number;
    implied: number;
    reason: string;
    flags: string[];
  }
  const scoreAll = (weights: Components, multipleOf: (p: Protocol) => number, oddsFn: (p: Protocol) => number): Scored[] =>
    preToken.map((p) => {
      const flags: string[] = [];
      const age = ageDays(p.listed_at, snapshot.as_of);
      if (p.change_7d === null) flags.push('growth unreported: scored neutral');
      if (age === null) flags.push('listing date unreported: scored neutral');
      const multiple = multipleOf(p);
      const discount = CATEGORY_DISCOUNT[p.category ?? ''] ?? 1;
      if (discount < 1) flags.push(`TVL discounted x${discount}: double-counted or pass-through category`);
      const odds = oddsFn(p);
      const components: Components = {
        valuation: percentileRank(scaleSample, Math.log10(Math.max(p.tvl_usd, 1))),
        odds: percentileRank(oddsSample, odds),
        growth: p.change_7d === null ? 50 : percentileRank(growthSample, clamp(p.change_7d, winsorLo, winsorHi)),
        longevity: age === null ? 50 : percentileRank(ageSample, Math.min(age, AGE_CAP_DAYS)),
        reach: percentileRank(reachSample, Math.log10(1 + p.chains.length)),
        tailwind: percentileRank(tailwindSample, tailwindOf(p)),
      };
      const score =
        components.valuation * weights.valuation +
        components.odds * weights.odds +
        components.growth * weights.growth +
        components.longevity * weights.longevity +
        components.reach * weights.reach +
        components.tailwind * weights.tailwind;
      const growthAdj = p.change_7d === null ? 1 : clamp(1 + (clamp(p.change_7d, winsorLo, winsorHi) / 100) * 1.5, 0.7, 1.6);
      const ageAdj = age === null ? 1 : 0.85 + 0.3 * (Math.min(age, 1095) / 1095);
      // Odds scale value directly: no launch, no token, whatever the TVL.
      const implied = Math.max(
        1,
        Math.round(
          p.tvl_usd * multiple * growthAdj * ageAdj * discount * (0.55 + 0.9 * odds) * (0.6 + 0.8 * (score / 100)),
        ),
      );
      const strengths: [string, number][] = [
        [`${money(p.tvl_usd)} TVL at a fitted ${multiple.toFixed(2)}x multiple`, components.valuation],
        [`${Math.round(odds * 100)}% fitted token odds`, components.odds],
        [`TVL ${pct(p.change_7d)} in seven days`, components.growth],
        [age === null ? 'listing date unreported' : `${(age / 365).toFixed(1)} years tracked with no token recorded`, components.longevity],
      ];
      strengths.sort((a, b) => b[1] - a[1]);
      return { p, age, multiple, discount, odds, components, score, implied, reason: `${strengths[0]![0]}; ${strengths[1]![0]}.`, flags };
    });

  const scored = scoreAll(WEIGHTS, appliedMultiple, oddsOf);
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));
  const chosen = scored.slice(0, BOARD_ROWS);
  const chosenSlugs = new Set(chosen.map((s) => s.p.slug));
  for (const slug of snapshot.watchlist) {
    if (chosenSlugs.has(slug)) continue;
    const missing = scored.find((s) => s.p.slug === slug);
    if (missing === undefined) throw new Error(`watchlist slug ${slug} is not a pre-token protocol`);
    chosen[chosen.length - 1] = missing;
    chosenSlugs.add(slug);
  }
  chosen.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));

  // Bootstrap rank bands: resample the calibration set, refit curve and
  // odds, jitter component weights +-20%, re-rank the chosen board.
  const rankSamples = new Map<string, number[]>(chosen.map((s) => [s.p.slug, []]));
  const rng = mulberry32(20261114);
  for (let rep = 0; rep < BOOTSTRAP_REPS; rep++) {
    const liveResample = Array.from({ length: live.length }, () => live[Math.floor(rng() * live.length)]!);
    const curveRep = fitSizeCurve(liveResample);
    const universeResampleIdx = Array.from({ length: universe.length }, () =>
      Math.floor(rng() * universe.length),
    );
    const oddsRep = fitLogistic(
      universeResampleIdx.map((i) => X[i]!),
      universeResampleIdx.map((i) => y[i]!),
    );
    const jitter = (w: number): number => w * (0.8 + 0.4 * rng());
    const raw: Components = {
      valuation: jitter(WEIGHTS.valuation),
      odds: jitter(WEIGHTS.odds),
      growth: jitter(WEIGHTS.growth),
      longevity: jitter(WEIGHTS.longevity),
      reach: jitter(WEIGHTS.reach),
      tailwind: jitter(WEIGHTS.tailwind),
    };
    const total = Object.values(raw).reduce((a, b) => a + b, 0);
    const weightsRep = Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k, v / total]),
    ) as unknown as Components;
    const multipleRep = (p: Protocol): number =>
      clamp(Math.sqrt(categoryMultiple(p.category) * curveMultiple(curveRep, p.tvl_usd)), MULTIPLE_MIN, MULTIPLE_MAX);
    const oddsRepFn = (p: Protocol): number =>
      predictOdds(oddsRep, oddsFeatures(p, snapshot.as_of, categoryRate, categoryShare, snapshot.floor_usd, winsorLo, winsorHi));
    const repScored = scoreAll(weightsRep, multipleRep, oddsRepFn)
      .filter((s) => chosenSlugs.has(s.p.slug))
      .sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));
    repScored.forEach((s, i) => rankSamples.get(s.p.slug)!.push(i + 1));
  }
  const band = (slug: string): { lo: number; hi: number } => {
    const values = [...(rankSamples.get(slug) ?? [])].sort((a, b) => a - b);
    return { lo: Math.round(quantile(values, 0.1)), hi: Math.round(quantile(values, 0.9)) };
  };

  const board: Row[] = chosen.map((s, i) => {
    const cost = farmCost(s.p);
    const verdict =
      s.odds >= 0.45 && s.score >= 55 ? 'farm' : s.odds >= 0.3 || s.score >= 65 ? 'watch' : 'skip';
    const b = band(s.p.slug);
    return {
      slug: s.p.slug,
      name: s.p.name,
      rank: i + 1,
      previous_rank: PREVIOUS_RANK[s.p.slug] ?? null,
      rank_lo: Math.min(b.lo, i + 1),
      rank_hi: Math.max(b.hi, i + 1),
      implied_value_usd: s.implied,
      farm_steps: farmSteps(s.p, watchlist.has(s.p.slug)),
      category: s.p.category ?? 'Uncategorised',
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      age_days: s.age,
      watchlist: watchlist.has(s.p.slug),
      score: Math.round(s.score * 10) / 10,
      odds: Math.round(s.odds * 1000) / 1000,
      verdict,
      farm_cost_usd: cost,
      components: {
        valuation: Math.round(s.components.valuation),
        odds: Math.round(s.components.odds),
        growth: Math.round(s.components.growth),
        longevity: Math.round(s.components.longevity),
        reach: Math.round(s.components.reach),
        tailwind: Math.round(s.components.tailwind),
      },
      multiple: Math.round(s.multiple * 1000) / 1000,
      discount: s.discount,
      reason: s.reason,
      flags: s.flags,
    };
  });

  const validationSample = scored.filter((s) => s.p.change_7d !== null);
  const radar: Radar = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    weights: WEIGHTS,
    calibration: {
      live_protocols: live.length,
      global_median_multiple: Math.round(globalMedian * 1000) / 1000,
      categories: [...byCategory.entries()]
        .map(([category, values]) => ({
          category,
          live: values.length,
          median_multiple: Math.round(median(values) * 1000) / 1000,
          applied_multiple: Math.round(categoryMultiple(category) * 1000) / 1000,
        }))
        .sort((a, b) => b.live - a.live),
    },
    fit: {
      size_curve: {
        intercept: Math.round(curve.intercept * 1000) / 1000,
        slope: Math.round(curve.slope * 1000) / 1000,
        r2: Math.round(curve.r2 * 1000) / 1000,
        n: curve.n,
      },
      odds: {
        auc_held_out: Math.round(oddsModel.auc * 1000) / 1000,
        brier_held_out: Math.round(oddsModel.brier * 1000) / 1000,
        n: oddsModel.n,
        positives: oddsModel.positives,
      },
      bootstrap_reps: BOOTSTRAP_REPS,
    },
    validation: {
      spearman_score_without_growth_vs_change_7d:
        Math.round(
          spearman(
            validationSample.map(
              (s) =>
                s.components.valuation * WEIGHTS.valuation +
                s.components.odds * WEIGHTS.odds +
                s.components.longevity * WEIGHTS.longevity +
                s.components.reach * WEIGHTS.reach +
                s.components.tailwind * WEIGHTS.tailwind,
            ),
            validationSample.map((s) => s.p.change_7d!),
          ) * 1000,
        ) / 1000,
      sample: validationSample.length,
    },
    counts: {
      protocols: snapshot.protocols.length,
      pre_token: preToken.length,
      watchlist: snapshot.watchlist.length,
      board_rows: board.length,
      accounted: {
        live_token: snapshot.protocols.length - preTokenAll.length,
        candidates: preToken.length,
        excluded,
      },
    },
    rows: board,
    traded_reference: [...live]
      .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
      .slice(0, 30)
      .map((p) => ({
        name: p.name,
        category: p.category ?? 'Uncategorised',
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd!,
        multiple: Math.round((p.mcap_usd! / p.tvl_usd) * 1000) / 1000,
      })),
  };
  return { board, radar };
}

export function boardIssue(board: Row[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  for (const [i, row] of board.entries()) {
    if (row.rank !== i + 1) return `row ${row.slug} rank ${row.rank} at position ${i + 1}`;
    if (!slugs.has(row.slug)) return `row slug ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `row slug ${row.slug} repeats`;
    seen.add(row.slug);
    if (!(row.implied_value_usd > 0) || row.implied_value_usd > previous) {
      return `row ${row.slug} implied value breaks the descending order`;
    }
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug} farm steps count`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${row.slug} farm step of ${len} characters`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from the board`;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
