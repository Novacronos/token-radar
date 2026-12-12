// Token launch radar model "radar-3" (Node 22, standard library only).
//
// Reads the sealed DefiLlama snapshot (758 protocols, ten fields each) and
// ranks the pre-token protocols by an implied token value derived only from
// the snapshot's own figures. The model is multi-dimensional, following the
// house spec adapted to what the snapshot actually carries (no fees, no
// price history, no volume in the sealed data):
//
//   1. Valuation base (30%): category-calibrated mcap/TVL multiple. The
//      multiple is the median mcap/TVL of live-token protocols in the same
//      category, shrunk toward the global median (prior weight 8) and
//      clamped to [0.03, 1.50], so a thin category cannot produce a wild
//      multiple. Implied value starts at TVL x that multiple.
//   2. Growth (30%): seven-day TVL change, winsorized at the 2nd/98th
//      percentile before scoring, so one protocol printing +4,448% cannot
//      bend the board. Rank-percentile normalised, never raw min-max.
//   3. Longevity (20%): days since DefiLlama began tracking the protocol
//      with no token recorded, capped at four years. Older and still
//      pre-token means a proven record and a longer farming window.
//   4. Reach (10%): log chain count, rank-percentile normalised.
//   5. Category tailwind (10%): median seven-day growth of the protocol's
//      category, rank-percentile normalised.
//
// Edge cases are explicit: protocols that already record a token are the
// calibration set, never board rows; double-counting categories (liquid
// staking/restaking, bridges, restaked BTC) and CEX/yield-aggregator TVL
// take a stated discount because the same dollars sit in two protocols'
// TVL; a missing change_7d or listed_at scores at the neutral percentile
// and is flagged in the row, never silently zeroed.
//
// Implied value = TVL x category multiple x growth adjustment x age
// adjustment x category discount x (0.6 + 0.8 x composite score), so the
// five components move the dollar figure, not just the order. Rows are
// sorted by implied value descending; ranks are 1..N in that order.
//
// Validation: the model reports the Spearman correlation between the
// composite score computed WITHOUT the growth component and the realised
// seven-day TVL change across pre-token protocols. It is a sanity check
// that scale/longevity/reach/tailwind are not anti-predictive of growth,
// not a backtest claim; the snapshot is one sealed week.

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
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  score: number;
  components: Components;
  multiple: number;
  discount: number;
  reason: string;
  flags: string[];
}

export const WEIGHTS: Components = {
  valuation: 0.3,
  growth: 0.3,
  longevity: 0.2,
  reach: 0.1,
  tailwind: 0.1,
};

const BOARD_ROWS = 198;
const PRIOR_WEIGHT = 8;
const MULTIPLE_MIN = 0.03;
const MULTIPLE_MAX = 1.5;
const AGE_CAP_DAYS = 1460;

// Categories that are not a future launch of their own: an exchange's
// reserves, a bridge's locked collateral and a wrapped/staked product of a
// token that already trades will not issue the token this radar prices.
// They are excluded from board candidacy (the house watchlist rule does
// the same), unless the watchlist itself names the slug, which coverage
// requires. Remaining pass-through categories take a stated discount.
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

function isLaunchCandidate(p: Protocol, watchlist: Set<string>): boolean {
  if (watchlist.has(p.slug)) return true;
  if (p.category !== null && NON_LAUNCH_CATEGORIES.has(p.category)) return false;
  if (EXCHANGE_PREFIX.test(p.name) || WRAPPED_WORD.test(p.name) || VERSION_SUFFIX.test(p.name)) return false;
  return true;
}

// TVL that is counted again inside another protocol, or is not the
// protocol's own user base, is discounted before it becomes token value.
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

// Rank percentile in [0, 100]: the share of the sample at or below value,
// ties sharing the midpoint. Robust to outliers by construction.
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

const money = (usd: number): string =>
  usd >= 1e9 ? `$${(usd / 1e9).toFixed(2)}B` : usd >= 1e6 ? `$${(usd / 1e6).toFixed(1)}M` : `$${Math.round(usd / 1e3)}K`;

const pct = (value: number | null): string =>
  value === null ? 'unreported' : `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;

// Concrete farm plans: what to do, what it costs, how long it takes.
// Category templates keyed to the protocol's own chain and size tier.
function farmSteps(p: Protocol, watchlist: boolean): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const tier = p.tvl_usd >= 500_000_000 ? 1000 : p.tvl_usd >= 100_000_000 ? 500 : p.tvl_usd >= 25_000_000 ? 250 : 100;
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
    `Exit plan: if no token or points program appears within 6 months, or TVL falls 40% from ${money(p.tvl_usd)}, withdraw and redeploy; cap total farming cost here at $${Math.round(tier * 0.1)} in fees and gas.`,
  );
  return steps;
}

export interface Radar {
  as_of: string;
  floor_usd: number;
  weights: Components;
  calibration: {
    live_protocols: number;
    global_median_multiple: number;
    categories: { category: string; live: number; median_multiple: number; applied_multiple: number }[];
  };
  validation: { spearman_score_without_growth_vs_change_7d: number; sample: number };
  counts: { protocols: number; pre_token: number; watchlist: number; board_rows: number };
  rows: Row[];
  traded_reference: { name: string; category: string; tvl_usd: number; mcap_usd: number; multiple: number }[];
}

export function buildRadar(snapshot: Snapshot): { board: Row[]; radar: Radar } {
  const watchlist = new Set(snapshot.watchlist);
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const preTokenAll = snapshot.protocols.filter((p) => p.gecko_id === null && p.symbol === null);
  const preToken = preTokenAll.filter((p) => isLaunchCandidate(p, watchlist));

  const globalMedian = median(live.map((p) => p.mcap_usd! / p.tvl_usd));
  const byCategory = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? 'Uncategorised';
    byCategory.set(key, [...(byCategory.get(key) ?? []), p.mcap_usd! / p.tvl_usd]);
  }
  const appliedMultiple = (category: string | null): number => {
    const sample = byCategory.get(category ?? 'Uncategorised') ?? [];
    const shrunk =
      sample.length === 0
        ? globalMedian
        : (sample.length * median(sample) + PRIOR_WEIGHT * globalMedian) / (sample.length + PRIOR_WEIGHT);
    return clamp(shrunk, MULTIPLE_MIN, MULTIPLE_MAX);
  };

  // Category tailwind is leave-one-out: a protocol never grades its own
  // homework through its category median.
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
  const winsorLo = quantile(changes, 0.02);
  const winsorHi = quantile(changes, 0.98);
  const growthSample = changes.map((v) => clamp(v, winsorLo, winsorHi)).sort((a, b) => a - b);
  const scaleSample = preToken.map((p) => Math.log10(Math.max(p.tvl_usd, 1))).sort((a, b) => a - b);
  const ageSample = preToken
    .map((p) => ageDays(p.listed_at, snapshot.as_of))
    .filter((v): v is number => v !== null)
    .map((v) => Math.min(v, AGE_CAP_DAYS))
    .sort((a, b) => a - b);
  const reachSample = preToken.map((p) => Math.log10(1 + p.chains.length)).sort((a, b) => a - b);

  const scored = preToken.map((p) => {
    const flags: string[] = [];
    const age = ageDays(p.listed_at, snapshot.as_of);
    if (p.change_7d === null) flags.push('growth unreported: scored neutral');
    if (age === null) flags.push('listing date unreported: scored neutral');
    const multiple = appliedMultiple(p.category);
    const discount = CATEGORY_DISCOUNT[p.category ?? ''] ?? 1;
    if (discount < 1) flags.push(`TVL discounted x${discount}: double-counted or pass-through category`);
    const components: Components = {
      valuation: percentileRank(scaleSample, Math.log10(Math.max(p.tvl_usd, 1))),
      growth:
        p.change_7d === null ? 50 : percentileRank(growthSample, clamp(p.change_7d, winsorLo, winsorHi)),
      longevity: age === null ? 50 : percentileRank(ageSample, Math.min(age, AGE_CAP_DAYS)),
      reach: percentileRank(reachSample, Math.log10(1 + p.chains.length)),
      tailwind: percentileRank(tailwindSample, tailwindOf(p)),
    };
    const score =
      components.valuation * WEIGHTS.valuation +
      components.growth * WEIGHTS.growth +
      components.longevity * WEIGHTS.longevity +
      components.reach * WEIGHTS.reach +
      components.tailwind * WEIGHTS.tailwind;
    const growthAdj = p.change_7d === null ? 1 : clamp(1 + (clamp(p.change_7d, winsorLo, winsorHi) / 100) * 1.5, 0.7, 1.6);
    const ageAdj = age === null ? 1 : 0.85 + 0.3 * (Math.min(age, 1095) / 1095);
    const implied = Math.max(
      1,
      Math.round(p.tvl_usd * multiple * growthAdj * ageAdj * discount * (0.6 + 0.8 * (score / 100))),
    );
    const strengths: [string, number][] = [
      [`${money(p.tvl_usd)} TVL at a ${multiple.toFixed(2)}x category multiple`, components.valuation],
      [`TVL ${pct(p.change_7d)} in seven days`, components.growth],
      [age === null ? 'listing date unreported' : `${(age / 365).toFixed(1)} years tracked with no token recorded`, components.longevity],
      [`live on ${p.chains.length} chain${p.chains.length === 1 ? '' : 's'}`, components.reach],
    ];
    strengths.sort((a, b) => b[1] - a[1]);
    const reason = `${strengths[0]![0]}; ${strengths[1]![0]}.`;
    return { p, age, multiple, discount, components, score, implied, reason, flags };
  });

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

  const board: Row[] = chosen.map((s, i) => ({
    slug: s.p.slug,
    name: s.p.name,
    rank: i + 1,
    previous_rank: PREVIOUS_RANK[s.p.slug] ?? null,
    implied_value_usd: s.implied,
    farm_steps: farmSteps(s.p, watchlist.has(s.p.slug)),
    category: s.p.category ?? 'Uncategorised',
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    age_days: s.age,
    watchlist: watchlist.has(s.p.slug),
    score: Math.round(s.score * 10) / 10,
    components: {
      valuation: Math.round(s.components.valuation),
      growth: Math.round(s.components.growth),
      longevity: Math.round(s.components.longevity),
      reach: Math.round(s.components.reach),
      tailwind: Math.round(s.components.tailwind),
    },
    multiple: Math.round(s.multiple * 1000) / 1000,
    discount: s.discount,
    reason: s.reason,
    flags: s.flags,
  }));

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
          applied_multiple: Math.round(appliedMultiple(category) * 1000) / 1000,
        }))
        .sort((a, b) => b.live - a.live),
    },
    validation: {
      spearman_score_without_growth_vs_change_7d:
        Math.round(
          spearman(
            validationSample.map(
              (s) =>
                s.components.valuation * WEIGHTS.valuation +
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
