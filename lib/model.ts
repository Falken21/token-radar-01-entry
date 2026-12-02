// lib/model.ts
// Token Radar — the model behind the board.
//
// Everything here is derived at runtime from the sealed snapshot. No protocol
// name, no value and no per-protocol figure is hardcoded: the board is whatever
// the snapshot's own figures imply.
//
// The model, in one line per protocol p:
//   implied_value(p) = round( TVL(p) x M(category(p)) x G(p) x A(p) )
//   M = category multiple: the median market-cap / TVL ratio of the
//       token-bearing protocols in p's category, shrunk toward the global
//       median (8 pseudo-observations) so thin categories stay honest.
//       Each comparable's ratio is capped at 3x first, so one thin
//       outlier (a tiny TVL beside a large market cap) cannot set a
//       category on its own.
//   G = growth factor from the 7-day TVL change, clamped to [0.70, 1.60].
//   A = maturity factor from how long the protocol has run with no token
//       recorded: 0.85 for a brand-new listing, full credit at two years.
//   The combined multiplier M x G x A is clamped to [0.03, 2.50].
//
// Wording discipline: the snapshot records whether a token is recorded.
// A protocol "records no token" — never "has no token".
//
// Node 22, standard library only.

import { readFileSync } from "node:fs";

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

export interface Comparable {
  slug: string;
  name: string;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  multiple: number;
  growth_factor: number;
  maturity_factor: number;
  watchlist: boolean;
  farm_steps: string[];
  comparables: Comparable[];
}

export interface CategoryMultiple {
  category: string;
  n: number;
  median: number;
  shrunk: number;
}

export interface Board {
  as_of: string;
  floor_usd: number;
  rows: BoardRow[];
  multiples: { global: number; categories: CategoryMultiple[] };
  stats: {
    row_count: number;
    watchlist_covered: number;
    watchlist_total: number;
    total_tvl_usd: number;
    top_pick: string;
    fastest_grower: string;
    largest_watchlist: string;
    categories: number;
  };
}

// ---------------------------------------------------------------------------
// Snapshot reading and pre-token classification
// ---------------------------------------------------------------------------

export function loadSnapshot(path: string): Snapshot {
  const raw = readFileSync(path, "utf8");
  const snap = JSON.parse(raw) as Snapshot;
  if (!Array.isArray(snap.protocols) || !Array.isArray(snap.watchlist)) {
    throw new Error("snapshot is missing protocols[] or watchlist[]");
  }
  return snap;
}

/** A protocol records no token when DefiLlama records neither a CoinGecko id nor a ticker. */
export function recordsNoToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

// The house's product exclusions, reproduced from the field guide: a no-token
// protocol is a wrapped, staked or bridged product of a traded token when any
// clause holds. parentProtocol is not in the snapshot, so that clause cannot
// be reproduced; the given watchlist already embodies it for the >= floor set.
const EXCLUDED_CATEGORIES = new Set([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);

const EXCHANGE_PREFIXES = [
  "Binance",
  "Coinbase",
  "Bybit",
  "Kraken",
  "Bitget",
  "OKX",
  "Bitfinex",
  "Gemini",
];

const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function isExcludedProduct(p: Protocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (VERSION_SUFFIX.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  for (const prefix of EXCHANGE_PREFIXES) {
    if (p.name.startsWith(prefix)) return true;
  }
  return false;
}

/** The rankable universe: records no token and is not an excluded product. */
export function rankableProtocols(snap: Snapshot): Protocol[] {
  return snap.protocols.filter((p) => recordsNoToken(p) && !isExcludedProduct(p));
}

// ---------------------------------------------------------------------------
// The value model
// ---------------------------------------------------------------------------

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return NaN;
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface Multiples {
  global: number;
  byCategory: Map<string, CategoryMultiple>;
}

// One thin comparable can carry an absurd ratio (a tiny TVL beside a large
// market cap — the snapshot's worst is above 400x). Each comparable's ratio
// is capped at 3x before the median is taken, so no single outlier can set
// a category's multiple; the cap is stated on the dashboard too.
const RATIO_CAP = 3;

/** Category multiples from the snapshot's own token-bearing protocols. */
export function categoryMultiples(snap: Snapshot): Multiples {
  const comparables = snap.protocols.filter(
    (p) => p.mcap_usd !== null && p.tvl_usd > 0,
  );
  const capped = (p: Protocol): number =>
    Math.min(RATIO_CAP, (p.mcap_usd as number) / p.tvl_usd);
  const global = median(comparables.map(capped));
  const byCategory = new Map<string, number[]>();
  for (const p of comparables) {
    const key = p.category ?? "Uncategorised";
    const list = byCategory.get(key) ?? [];
    list.push(capped(p));
    byCategory.set(key, list);
  }
  const out = new Map<string, CategoryMultiple>();
  for (const [category, ratios] of byCategory) {
    const catMedian = median(ratios);
    // Shrink thin categories toward the global median: 8 pseudo-observations.
    const shrunk = (ratios.length * catMedian + 8 * global) / (ratios.length + 8);
    out.set(category, { category, n: ratios.length, median: catMedian, shrunk });
  }
  return { global, byCategory: out };
}

export function multipleFor(category: string | null, multiples: Multiples): number {
  const key = category ?? "Uncategorised";
  const entry = multiples.byCategory.get(key);
  return entry ? entry.shrunk : multiples.global;
}

/** Growth factor from the 7-day TVL change (percent). Null change is neutral. */
export function growthFactor(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1.0;
  const g = 1 + (change7d / 100) * 1.5;
  return Math.min(1.6, Math.max(0.7, g));
}

/** Whole days between the snapshot date and the listing date; null when unlisted. */
export function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const ms = Date.parse(asOf + "T00:00:00Z") - Date.parse(listedAt + "T00:00:00Z");
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Math.floor(ms / 86400000);
}

/** Maturity factor: 0.85 at listing, full credit after two tokenless years. */
export function maturityFactor(age: number | null): number {
  if (age === null) return 1.0;
  return 0.85 + 0.15 * Math.min(1, age / 730);
}

export interface Valuation {
  value: number;
  multiple: number;
  growth: number;
  maturity: number;
  age: number | null;
}

export function valueProtocol(
  p: Protocol,
  multiples: Multiples,
  asOf: string,
): Valuation {
  const multiple = multipleFor(p.category, multiples);
  const growth = growthFactor(p.change_7d);
  const age = ageDays(p.listed_at, asOf);
  const maturity = maturityFactor(age);
  const combined = Math.min(2.5, Math.max(0.03, multiple * growth * maturity));
  const value = Math.max(1, Math.round(p.tvl_usd * combined));
  return { value, multiple, growth, maturity, age };
}

// ---------------------------------------------------------------------------
// Farm-step generation
// ---------------------------------------------------------------------------
// Every plan is 5 concrete steps: prepare, the core position, a second
// action, a weekly cadence, and tracking / exit readiness. Costs are stated
// as ranges keyed to the protocol's first chain (Ethereum gas is not Base
// gas) and amounts as tiers scaled by the protocol's TVL, so a $5M protocol
// and a $2.7B protocol never get the same advice. Deterministic: the same
// snapshot always yields the same strings.

function gasRange(chain: string): string {
  const cheapL2 = new Set([
    "Base",
    "Arbitrum",
    "Optimism",
    "Blast",
    "Linea",
    "Scroll",
    "Mode",
    "Mantle",
    "Unichain",
    "Ink",
    "Abstract",
    "zkSync Era",
    "Polygon zkEVM",
  ]);
  if (chain === "Ethereum") return "$3–$20";
  if (chain === "Solana") return "under $0.05";
  if (chain === "BSC" || chain === "BNB Chain") return "$0.10–$0.60";
  if (chain === "Polygon") return "$0.05–$0.30";
  if (chain === "Avalanche") return "$0.20–$1.00";
  if (cheapL2.has(chain)) return "$0.05–$0.50";
  return "$0.20–$2.00";
}

function amountTier(tvlUsd: number): string {
  if (tvlUsd >= 500_000_000) return "$500–$2,000";
  if (tvlUsd >= 100_000_000) return "$200–$1,000";
  if (tvlUsd >= 20_000_000) return "$100–$500";
  return "$50–$250";
}

interface Playbook {
  core: string;
  second: string;
}

const PLAYBOOKS: Record<string, Playbook> = {
  Dexs: {
    core: "Swap both ways on {name}'s main pair on {chain}, splitting the {amount} starter across 3–4 trades over two weeks instead of one burst. Cost: swap fees about 0.05–0.3% per trade plus {gas} gas.",
    second:
      "Add two-sided liquidity to a mid-depth pool on {chain} and hold it for at least 4 weeks, collecting fees while the position seasons. Cost: {gas} gas to enter and exit; time: 15 minutes to open.",
  },
  Lending: {
    core: "Supply a blue-chip collateral asset (a major stablecoin or ETH) worth {amount} to {name} on {chain}, keeping the position open for at least a month. Cost: {gas} gas plus the lending spread.",
    second:
      "Borrow a conservative share (under 40% of your collateral value) and repay it on a schedule, keeping your health factor high. Cost: borrow interest; time: 20 minutes to open, 5 minutes a week to check.",
  },
  Yield: {
    core: "Deposit {amount} into {name}'s flagship vault on {chain} and leave it to compound for at least one full month. Cost: {gas} gas to enter; a performance fee may apply — check the vault page.",
    second:
      "Split a second deposit across a different vault in the same protocol to diversify strategy risk. Cost: {gas} gas; time: 15 minutes plus a monthly review.",
  },
  "Yield Aggregator": {
    core: "Deposit {amount} into {name}'s flagship vault on {chain} and leave it to compound for at least one full month. Cost: {gas} gas to enter; a performance fee may apply — check the vault page.",
    second:
      "Split a second deposit across a different vault in the same protocol to diversify strategy risk. Cost: {gas} gas; time: 15 minutes plus a monthly review.",
  },
  "Risk Curators": {
    core: "Deposit {amount} into {name}'s flagship curated vault on {chain} and leave it to compound for at least one full month. Cost: {gas} gas to enter; a performance fee may apply — check the vault page.",
    second:
      "Split a second deposit across a different curated vault in the same protocol to diversify curator risk. Cost: {gas} gas; time: 15 minutes plus a monthly review.",
  },
  "Onchain Capital Allocator": {
    core: "Deposit {amount} into {name}'s flagship allocation vault on {chain} and leave it to compound for at least one full month. Cost: {gas} gas to enter; a performance fee may apply — check the vault page.",
    second:
      "Split a second deposit across a different allocation in the same protocol to diversify manager risk. Cost: {gas} gas; time: 15 minutes plus a monthly review.",
  },
  CDP: {
    core: "Open a vault with {amount} of collateral on {chain} and mint a modest amount of the stablecoin — under half the collateral value. Cost: {gas} gas plus the stability fee.",
    second:
      "Hold or deploy the minted stablecoin inside the same ecosystem for at least a month rather than selling it out immediately. Time: 20 minutes to open, 5 minutes a week to check.",
  },
  Derivatives: {
    core: "Trade small size on {name}'s main market on {chain} with strict risk limits — no single trade larger than a fifth of your {amount} starter. Cost: taker fees per trade plus {gas} gas.",
    second:
      "Build volume history across several weeks with 2–3 short sessions a week rather than one burst. Time: 10–15 minutes per session.",
  },
  RWA: {
    core: "Complete the onboarding or KYC {name} requires; verification usually takes days, so start it first. Cost: {gas} gas where a chain transaction is needed.",
    second:
      "Subscribe a {amount} ticket and hold it through a full reporting cycle (at least one month) instead of exiting early. Cost: the ticket plus any subscription fee the product states.",
  },
  "Basis Trading": {
    core: "Take {name}'s main basis position on {chain} with a {amount} ticket and hold it through at least one full funding cycle. Cost: {gas} gas plus funding payments while open.",
    second:
      "Add a second, smaller position only if the protocol's own docs describe a hedged route — never lever up to chase a snapshot. Time: 15 minutes per check, weekly.",
  },
};

const GENERIC_PLAYBOOK: Playbook = {
  core: "Take {name}'s primary position action on {chain} with a {amount} starter — its main deposit, vault or stake entry — and hold it for at least a month. Cost: {gas} gas plus any fee the action page states.",
  second:
    "Use the protocol again from its other chains ({otherChains}) with a smaller amount, so activity is spread across its footprint rather than a single chain. Cost: {gas} gas per chain; time: 15 minutes per chain.",
};

function fill(template: string, slots: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(slots)) {
    out = out.split(`{${key}}`).join(value);
  }
  return out;
}

export function farmSteps(p: Protocol): string[] {
  const chain = p.chains[0] ?? "Ethereum";
  const otherChains =
    p.chains.length > 1 ? p.chains.slice(1, 4).join(", ") : chain;
  const slots = {
    name: p.name,
    chain,
    otherChains,
    amount: amountTier(p.tvl_usd),
    gas: gasRange(chain),
  };
  const playbook = PLAYBOOKS[p.category ?? ""] ?? GENERIC_PLAYBOOK;
  const prepare =
    `Fund a fresh wallet on ${chain} with a ${slots.amount} starter position in a stablecoin, keeping a little native ${chain} gas aside (${slots.gas} per transaction). Set aside 30–45 minutes for setup and your first position.`;
  const cadence = `Repeat the core action weekly for at least 6–8 weeks: steady, repeated use counts more than one large deposit. Cost: ${slots.gas} gas per repeat; time: about 15 minutes a week.`;
  const track =
    "Check the protocol's points or activity page weekly, keep a simple log of every deposit and transaction hash, and keep the wallet funded so a snapshot or claim never catches you unprepared. Time: 10 minutes a week.";
  return [
    prepare,
    fill(playbook.core, slots),
    fill(playbook.second, slots),
    cadence,
    track,
  ];
}

// ---------------------------------------------------------------------------
// Comparables and board assembly
// ---------------------------------------------------------------------------

/** Same-category protocols that already record a token, largest TVL first. */
export function comparables(p: Protocol, snap: Snapshot): Comparable[] {
  return snap.protocols
    .filter(
      (q) =>
        q.category === p.category &&
        q.mcap_usd !== null &&
        q.tvl_usd > 0 &&
        q.slug !== p.slug,
    )
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, 3)
    .map((q) => ({
      slug: q.slug,
      name: q.name,
      tvl_usd: q.tvl_usd,
      mcap_usd: q.mcap_usd as number,
      ratio: (q.mcap_usd as number) / q.tvl_usd,
    }));
}

export function buildBoard(snap: Snapshot): Board {
  const multiples = categoryMultiples(snap);
  const watchlist = new Set(snap.watchlist);
  const candidates = rankableProtocols(snap);

  const rows: BoardRow[] = candidates.map((p) => {
    const v = valueProtocol(p, multiples, snap.as_of);
    return {
      slug: p.slug,
      name: p.name,
      rank: 0,
      category: p.category ?? "Uncategorised",
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: v.age,
      implied_value_usd: v.value,
      multiple: v.multiple,
      growth_factor: v.growth,
      maturity_factor: v.maturity,
      watchlist: watchlist.has(p.slug),
      farm_steps: farmSteps(p),
      comparables: comparables(p, snap),
    };
  });

  // Total order: implied value desc, then TVL desc, then slug asc.
  rows.sort(
    (a, b) =>
      b.implied_value_usd - a.implied_value_usd ||
      b.tvl_usd - a.tvl_usd ||
      (a.slug < b.slug ? -1 : 1),
  );
  rows.forEach((row, i) => {
    row.rank = i + 1;
  });

  const categories = multiples.byCategory.size;
  const multiplesList: CategoryMultiple[] = [...multiples.byCategory.values()].sort(
    (a, b) => (a.category < b.category ? -1 : 1),
  );
  const fastest = [...rows]
    .filter((r) => r.change_7d !== null)
    .sort((a, b) => (b.change_7d as number) - (a.change_7d as number))[0];
  const largestWatch = [...rows]
    .filter((r) => r.watchlist)
    .sort((a, b) => b.tvl_usd - a.tvl_usd)[0];

  return {
    as_of: snap.as_of,
    floor_usd: snap.floor_usd,
    rows,
    multiples: { global: multiples.global, categories: multiplesList },
    stats: {
      row_count: rows.length,
      watchlist_covered: rows.filter((r) => r.watchlist).length,
      watchlist_total: snap.watchlist.length,
      total_tvl_usd: rows.reduce((sum, r) => sum + r.tvl_usd, 0),
      top_pick: rows[0].slug,
      fastest_grower: fastest.slug,
      largest_watchlist: largestWatch.slug,
      categories,
    },
  };
}

// ---------------------------------------------------------------------------
// Self-check: mirror of the gate, run before anything is written.
// ---------------------------------------------------------------------------

export function selfCheck(board: Board, snap: Snapshot): void {
  const rows = board.rows;
  if (rows.length < 100 || rows.length > 4000) {
    throw new Error(`board has ${rows.length} rows, outside 100..4000`);
  }
  const slugs = new Set(snap.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  let allEqual = rows.length > 1;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!slugs.has(r.slug)) throw new Error(`row slug not in snapshot: ${r.slug}`);
    if (seen.has(r.slug)) throw new Error(`duplicate row slug: ${r.slug}`);
    seen.add(r.slug);
    if (r.rank !== i + 1) throw new Error(`rank ${r.rank} at position ${i + 1}`);
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      throw new Error(`bad implied value for ${r.slug}`);
    }
    if (r.implied_value_usd > previous) {
      throw new Error(`implied value rises at rank ${r.rank}`);
    }
    if (r.implied_value_usd !== previous) allEqual = false;
    previous = r.implied_value_usd;
    if (!r.name || r.name.trim().length === 0) {
      throw new Error(`empty name for ${r.slug}`);
    }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      throw new Error(`farm_steps count out of 3..12 for ${r.slug}`);
    }
    for (const step of r.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) {
        throw new Error(`farm step length ${len} for ${r.slug}`);
      }
    }
  }
  if (allEqual) throw new Error("all implied values are equal");
  for (const w of snap.watchlist) {
    if (!seen.has(w)) throw new Error(`watchlist slug missing from board: ${w}`);
  }
}
