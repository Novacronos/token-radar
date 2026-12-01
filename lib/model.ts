// Token radar model: one sealed DefiLlama snapshot in, one ranked board out.
//
// The board ranks every protocol the snapshot records with no token, minus the
// products that are not a future launch of their own: exchanges, bridges,
// liquid-staking wrappers and versioned pools of a protocol that already has a
// token. The snapshot's watchlist is always covered (the floor, never the
// ceiling) and the live-token protocols are kept in a separate view with the
// market's own numbers, never mixed into the ranking.
//
// Implied value is derived only from the snapshot's own figures:
//
//   base_multiple = median(mcap_usd / tvl_usd) over the snapshot's live-token
//                   protocols, clamped to [0.05, 1.50]
//   growth        = clamp(change_7d, -50, 100) per cent
//   growth_mult   = 1 + (growth / 100) x 0.40
//   maturity_mult = 0.55 + 0.45 x min(age_days, 1095) / 1095   (unknown age: 365)
//   reach_mult    = 1 + 0.02 x min(chains - 1, 10)
//   implied       = max(1, round(tvl_usd x base_multiple x growth_mult
//                                x maturity_mult x reach_mult))
//
// The base multiple is calibrated on the snapshot itself: it is what the
// market currently pays, per dollar of TVL, for the protocols whose token
// already trades. No protocol name is special-cased anywhere below.

export interface SnapshotProtocol {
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
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  base_multiple: number;
  calibration_sample: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  reach_per_chain: number;
  reach_max_chains: number;
}

export const MODEL_VERSION = 'radar-2';

const DAY_MS = 86_400_000;

/** Categories that are a wrapper or venue for a token that already trades. */
const WRAPPER_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPER_WORD = /\b(wrapped|staked|staking)\b/i;

/** A protocol records no token when all three token fields are null. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** A pre-token protocol that is a candidate for its own future launch. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && WRAPPER_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name) || WRAPPER_WORD.test(p.name)) return false;
  return !EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e));
}

/** Whole days from listed_at to the snapshot date; null when unknown. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/**
 * Calibrate the base multiple on the snapshot's live-token protocols: the
 * median market-cap-to-TVL ratio the market pays today. Falls back to 0.25
 * when the snapshot carries too few live protocols to measure.
 */
export function calibrateBaseMultiple(snapshot: Snapshot): { multiple: number; sample: number } {
  const ratios = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => p.mcap_usd! / p.tvl_usd)
    .sort((a, b) => a - b);
  if (ratios.length < 10) return { multiple: 0.25, sample: ratios.length };
  const mid = Math.floor(ratios.length / 2);
  const median = ratios.length % 2 === 1 ? ratios[mid]! : (ratios[mid - 1]! + ratios[mid]!) / 2;
  return { multiple: Math.min(1.5, Math.max(0.05, median)), sample: ratios.length };
}

export function modelFor(snapshot: Snapshot): ModelConstants {
  const { multiple, sample } = calibrateBaseMultiple(snapshot);
  return {
    base_multiple: Math.round(multiple * 1e4) / 1e4,
    calibration_sample: sample,
    growth_weight: 0.4,
    growth_floor: -50,
    growth_cap: 100,
    maturity_floor: 0.55,
    maturity_range: 0.45,
    maturity_days: 1095,
    unknown_age_days: 365,
    reach_per_chain: 0.02,
    reach_max_chains: 10,
  };
}

export interface Valuation {
  implied: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  reach_multiplier: number;
  age_days: number | null;
}

/** The implied value of one protocol under the model, with every factor shown. */
export function impliedValue(p: SnapshotProtocol, asOf: string, model: ModelConstants): Valuation {
  const age = ageDays(asOf, p.listed_at);
  const rawGrowth = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0;
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const reachMult = 1 + model.reach_per_chain * Math.min(Math.max(p.chains.length - 1, 0), model.reach_max_chains);
  const implied = Math.max(1, Math.round(p.tvl_usd * model.base_multiple * growthMult * maturityMult * reachMult));
  return {
    implied,
    growth_pct: growthPct,
    growth_multiplier: Math.round(growthMult * 1e4) / 1e4,
    maturity_multiplier: Math.round(maturityMult * 1e4) / 1e4,
    reach_multiplier: Math.round(reachMult * 1e4) / 1e4,
    age_days: age,
  };
}

// --- Farm plans -----------------------------------------------------------
// Every plan is derived from the protocol's own record: its category picks
// the qualifying action, its first chain sets the gas estimate, its TVL sets
// the capital tier and its age sets the hold. Each step states what it costs
// and how long it takes.

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** Rough one-transaction gas by chain family, in dollars. */
function gasFor(chain: string): string {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 'about $6 to $15 of gas at normal congestion';
  if (c.includes('solana')) return 'under $0.05 of network fees';
  if (c.includes('hyperliquid') || c.includes('monad') || c.includes('plasma')) return 'under $0.20 of gas';
  if (c.includes('binance') || c.includes('bsc')) return 'about $0.30 of gas';
  return 'about $0.50 of gas on this chain';
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 500;
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 250_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 120) return 75;
  if (age < 365) return 45;
  return 30;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The qualifying action for the protocol's category. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('uncollateralized'))
    return `Supply $${capital} of USDC to ${name} on ${chain}, borrow a small amount against it and repay, so both sides of the market see your wallet.`;
  if (c.includes('dex') || c.includes('liquidity') || c.includes('farm'))
    return `Add $${capital} of liquidity to ${name}'s deepest pool on ${chain} and leave the LP position in place.`;
  if (c.includes('yield') || c.includes('allocator') || c.includes('curator') || c.includes('basis'))
    return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares in the same wallet.`;
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('interest rate') || c.includes('otc'))
    return `Deposit $${capital} of USDC margin on ${name}, open one small position and close it after a day.`;
  if (c.includes('stable') || c.includes('payments') || c.includes('card'))
    return `Mint or hold $${capital} of ${name}'s stable asset on ${chain} and make one transfer with it.`;
  if (c.includes('rwa') || c.includes('indexes'))
    return `Buy $${capital} of ${name}'s yield asset on ${chain} and hold it in the farming wallet.`;
  if (c.includes('staking') || c.includes('restak'))
    return `Stake $${capital} of the chain's asset through ${name} and keep the staking receipt.`;
  if (c.includes('bridge'))
    return `Bridge $${capital} of USDC through ${name} to ${chain} and use the bridged funds in its app.`;
  if (c.includes('prediction'))
    return `Fund $${capital} on ${name} and take one small position in a liquid market.`;
  if (c.includes('insurance'))
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  if (c.includes('governance'))
    return `Take part in ${name}'s governance or incentives program on ${chain} with $${capital} at work.`;
  if (c.includes('chain'))
    return `Bridge $${capital} onto ${name} and use two of its native apps so the wallet is active on-chain.`;
  if (c.includes('btc'))
    return `Deposit $${capital} of BTC exposure through ${name} on ${chain} and keep the receipt token.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** A six-step farm plan with a cost and a time on every step. */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  return [
    {
      text: `Create a fresh wallet for ${p.name} only, fund it on ${chain}, and keep its seed phrase offline.`,
      cost: `${gas} for the first funding transaction`,
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital plus ${gas}`,
      time: '15 minutes to set up',
    },
    {
      text: `Repeat one qualifying action every week on ${chain} (a deposit, swap, borrow or vote) so the wallet stays active across snapshots.`,
      cost: `${gas} each week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days; younger protocols usually run longer qualifying windows.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Check ${p.name}'s own points or rewards page before withdrawing, and claim only from a link the protocol itself publishes.`,
      cost: 'nothing to check; never pay a fee to claim',
      time: '10 minutes',
    },
    {
      text: `Log the wallet, dates and transaction hashes so the position can be repeated, topped up or unwound.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** One step as a single board.json string, inside the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and recheck the protocol's page.`;
  return s;
}

// --- Board assembly -------------------------------------------------------

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    reach_multiplier: number;
  };
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  symbol: string | null;
  change_7d: number | null;
  mcap_tvl_ratio: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  live_size: number;
  rows: BoardRow[];
  live: LiveRow[];
}

const bySlugAsc = (a: { slug: string }, b: { slug: string }): number => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);

/** The ranked board: watchlist first by construction, then every rankable pre-token protocol. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlist = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => ({ p, v: impliedValue(p, snapshot.as_of, model) }));
  scored.sort((a, b) => b.v.implied - a.v.implied || bySlugAsc(a.p, b.p));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    token_status: 'pre-token',
    watchlist: watchlist.has(s.p.slug),
    age_days: s.v.age_days,
    implied_value_usd: s.v.implied,
    model: {
      base_multiple: model.base_multiple,
      growth_pct: s.v.growth_pct,
      growth_multiplier: s.v.growth_multiplier,
      maturity_multiplier: s.v.maturity_multiplier,
      reach_multiplier: s.v.reach_multiplier,
    },
    farm_steps: farmSteps(s.p, s.v.age_days).map(stepText),
  }));
}

/** Live-token protocols by market cap: the market's own values, shown apart. */
export function liveRows(snapshot: Snapshot, limit = 30): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || bySlugAsc(a, b))
    .slice(0, limit)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      symbol: p.symbol,
      change_7d: p.change_7d,
      mcap_tvl_ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? Math.round((p.mcap_usd / p.tvl_usd) * 1e4) / 1e4 : null,
    }));
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData; model: ModelConstants } {
  const model = modelFor(snapshot);
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    live_size: live.length,
    rows: board,
    live,
  };
  return { board, radar, model };
}

/** Why a board is not one the gate will take, or null. Mirrors the gate's board rows. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'the board repeats a slug';
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const invented = board.filter((r) => !known.has(r.slug));
  if (invented.length > 0) return `the board invents slugs: ${invented.slice(0, 5).map((r) => r.slug).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd)
    return 'every row shares one implied value: not a ranking';
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000)
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
  }
  return null;
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new Error('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new Error('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new Error('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new Error('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new Error('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd))
      throw new Error(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** The dashboard's dataset as one script beside the page: no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
