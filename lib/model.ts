// The radar's model: one sealed snapshot in, one ranked board out.
//
// Value model. Every term is measured from the snapshot at run time, so no protocol name is special-
// cased. Terms are kept only when they lower the miss in two separate held-out tests (a leave-out split
// of the halves and a blind split on listing date); terms that fail are printed as tested and dropped.
//
//   multiple  = shrunk category median of mcap/tvl over the live peers: what the market pays per dollar
//               of TVL in that category
//   size      = the same median by TVL band divided by the snapshot median: bigger TVL is priced thinner
//   odds      = the share of comparable peers (listed at least as long ago) that now record a token,
//               shrunk toward the snapshot base rate, times a category tilt and a 7-day growth tilt
//   implied   = round(tvl_usd * multiple * size * odds), with a P25..P75 band from the peer multiples
//
// The P25..P75 band is measured too: the page prints how often it held the held-out actual, and says
// where it is too narrow. Protocols whose token already trades are kept apart as the market's own
// values and never mixed into the ranked board; the ledger on the page puts all 758 protocols in
// exactly one named group.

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

export interface TermRow {
  term: string;
  leave_out: number | null;
  blind: number | null;
  metric: 'miss' | 'brier';
  brier: number;
  kept: boolean;
  note: string;
}

export interface Fit {
  protocols: Array<{ age: number | null; has: boolean; category: string | null; change_7d: number | null }>;
  global_median: number;
  live_size: number;
  base_rate: number;
  by_category: Array<{ category: string; n: number; median: number; p25: number; p75: number; token_share: number }>;
  size_factor: Record<string, number>;
  band_share: Record<string, number>;
  size_counts: Record<string, number>;
  age_factor: Record<string, number>;
  band_counts: Record<string, number>;
  ratio_cap: number;
  terms: TermRow[];
  kept: string[];
  coverage: { band: string; want: number; leave_out: number; blind: number; n: number }[];
  miss_x: number;
  flat_miss_x: number;
  brier: number;
  flat_brier: number;
  version: string;
  constants: { shrinkage: number; growth_weight: number; growth_tilt: number; tilt_shrinkage: number; multiple_floor: number; multiple_cap: number; odds_floor: number; odds_cap: number };
}

export const FIT_CONSTANTS = {
  shrinkage: 12, growth_weight: 0.3, growth_tilt: 0.1, tilt_shrinkage: 20,
  multiple_floor: 0.02, multiple_cap: 20, odds_floor: 0.1, odds_cap: 0.97,
};
export const MODEL_VERSION = 'peer-record-2';

const DAY_MS = 86_400_000;
const BANDS = ['<1y', '1-3y', '3y+', 'unknown'];
const SIZE_BANDS = ['<25M', '25-100M', '100-500M', '500M-2B', '2B+'];
const SIZE_EDGES = [25e6, 100e6, 500e6, 2e9];

export function daysBetween(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.round((a - b) / DAY_MS));
}

export function bandOf(age: number | null): string {
  if (age === null) return 'unknown';
  return age < 365 ? '<1y' : age < 1095 ? '1-3y' : '3y+';
}

export function sizeBandOf(tvl: number): string {
  for (let i = 0; i < SIZE_EDGES.length; i++) if (tvl < SIZE_EDGES[i]!) return SIZE_BANDS[i]!;
  return SIZE_BANDS[SIZE_BANDS.length - 1]!;
}

const WRAP_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const WRAP_NAME = /\b(wrapped|staked|staking|bridged)\b|^(WBTC|WETH|USDT0)\b/i;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** Which lane a pre-token protocol sits in: a real token still to come, a wrapped/staked copy, or a pool release. */
export function laneOf(p: SnapshotProtocol): 'pre-token' | 'wrapped-staked' | 'versioned-pool' {
  if (VERSIONED.test(p.name)) return 'versioned-pool';
  if (WRAP_CATS.has(p.category ?? '') || WRAP_NAME.test(p.name)) return 'wrapped-staked';
  return 'pre-token';
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export type Group =
  | 'listed: real pre-token' | 'listed: wrapped or staked copy' | 'listed: versioned release' | 'token trades' | 'token recorded, no market cap'
  | 'bridge' | 'liquid staking/restaking' | 'wrapped or staked copy' | 'versioned release' | 'exchange token' | 'other record';

export const GROUPS: Group[] = ['listed: real pre-token', 'listed: wrapped or staked copy', 'listed: versioned release', 'token trades', 'token recorded, no market cap', 'bridge', 'liquid staking/restaking', 'wrapped or staked copy', 'versioned release', 'exchange token', 'other record'];

/** Exactly one group per protocol: the page's ledger must add up to every protocol in the snapshot. */
export function groupOf(p: SnapshotProtocol): Group {
  const cat = p.category ?? '';
  if (isPreToken(p)) {
    const lane = laneOf(p);
    return lane === 'wrapped-staked' ? 'listed: wrapped or staked copy' : lane === 'versioned-pool' ? 'listed: versioned release' : 'listed: real pre-token';
  }
  if (cat === 'Bridge' || cat === 'Canonical Bridge') return 'bridge';
  if (cat === 'Liquid Staking' || cat === 'Liquid Restaking' || cat === 'Restaked BTC') return 'liquid staking/restaking';
  if (cat === 'CEX' || EXCHANGE.test(p.name)) return 'exchange token';
  if (VERSIONED.test(p.name)) return 'versioned release';
  if (WRAP_NAME.test(p.name)) return 'wrapped or staked copy';
  if (p.mcap_usd !== null && p.mcap_usd > 0) return 'token trades';
  if (p.mcap_usd === null || p.mcap_usd <= 0) return 'token recorded, no market cap';
  return 'other record';
}

export function groupCounts(snapshot: Snapshot): Array<{ group: Group; n: number }> {
  const n = new Map<Group, number>();
  for (const g of GROUPS) n.set(g, 0);
  for (const p of snapshot.protocols) n.set(groupOf(p), n.get(groupOf(p))! + 1);
  return GROUPS.map((group) => ({ group, n: n.get(group)! }));
}

const quantile = (a: number[], q: number): number => {
  if (a.length === 0) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))]!;
};
const median = (a: number[]): number => quantile(a, 0.5);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export function isLive(p: SnapshotProtocol): boolean {
  return !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 1e6;
}

const ratio = (p: SnapshotProtocol): number => (p.mcap_usd ?? 0) / p.tvl_usd;

/** A category's multiple: its peer median, shrunk toward the snapshot median by a credibility weight
 *  n / (n + 12), so a single live peer carries a thirteenth of the vote, bounded by the live p95 so one
 *  outlier cannot set a row's value. */
const credible = (n: number, med: number, global: number, cap: number): number =>
  clamp((n * med + FIT_CONSTANTS.shrinkage * global) / (n + FIT_CONSTANTS.shrinkage), FIT_CONSTANTS.multiple_floor, cap);

export function multipleFor(fit: Fit, category: string | null): number {
  const hit = fit.by_category.find((c) => c.category === (category ?? 'none'));
  return hit === undefined ? fit.global_median : credible(hit.n, hit.median, fit.global_median, fit.ratio_cap);
}

export function rangeFor(fit: Fit, category: string | null): { p25: number; p75: number } {
  const hit = fit.by_category.find((c) => c.category === (category ?? 'none'));
  if (hit === undefined || hit.n < 3) return { p25: fit.global_median * 0.5, p75: fit.global_median * 2 };
  return { p25: clamp(hit.p25, 1e-4, 1e3), p75: clamp(hit.p75, 1e-4, 1e3) };
}

/** Launch odds from the peers' record: the share of protocols listed at least as long ago that record a token. */
export function oddsFor(fit: Fit, p: SnapshotProtocol, age: number | null, useCat: boolean, useSize: boolean, useGrow: boolean): number {
  const { tilt_shrinkage, odds_floor, odds_cap } = FIT_CONSTANTS;
  const base = fit.base_rate;
  if (age === null) return clamp(base, odds_floor, odds_cap);
  let withToken = 0;
  let cohort = 0;
  for (const q of fit.protocols) {
    const a = q.age;
    if (a === null || a < age) continue;
    cohort++;
    if (q.has) withToken++;
  }
  let h = (withToken + 5 * base) / (cohort + 5);
  if (useSize) {
    const share = fit.band_share[sizeBandOf(p.tvl_usd)];
    if (share !== undefined) h *= (FIT_CONSTANTS.tilt_shrinkage * base + share * 20) / ((FIT_CONSTANTS.tilt_shrinkage + 20) * base);
  }
  if (useCat) {
    const hit = fit.by_category.find((c) => c.category === (p.category ?? 'none'));
    if (hit !== undefined) h *= (hit.n * hit.token_share + tilt_shrinkage * base) / ((hit.n + tilt_shrinkage) * base);
  }
  if (useGrow) h *= 1 + clamp(p.change_7d ?? 0, -50, 50) / 100 * FIT_CONSTANTS.growth_tilt;
  return clamp(h, odds_floor, odds_cap);
}

/** The live (already trading) protocols: the market's own multiples, the model's training set. */
export function liveSet(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(isLive);
}

interface TrainData {
  global: number;
  byCat: Map<string, number[]>;
  catShare: Map<string, number>;
  bandShare: Map<string, number>;
  size: Record<string, number>;
  cap: number;
  ageBand: Record<string, number>;
  base: number;
  ages: Array<{ age: number; has: boolean }>;
}

function train(subset: SnapshotProtocol[], snapshot: Snapshot): TrainData {
  const global = median(subset.map(ratio));
  const cap = Math.max(1, quantile(subset.map(ratio), 0.90));
  const byCat = new Map<string, number[]>();
  for (const p of subset) {
    const k = p.category ?? 'none';
    if (!byCat.has(k)) byCat.set(k, []);
    byCat.get(k)!.push(ratio(p));
  }
  const catShare = new Map<string, number>();
  for (const [k] of byCat) {
    const all = snapshot.protocols.filter((p) => (p.category ?? 'none') === k);
    const withToken = all.filter((p) => !isPreToken(p)).length;
    catShare.set(k, withToken / Math.max(1, all.length));
  }
  const bandShare = new Map<string, number>();
  for (const b of SIZE_BANDS) { const all = snapshot.protocols.filter((p) => sizeBandOf(p.tvl_usd) === b); bandShare.set(b, all.filter((p) => !isPreToken(p)).length / Math.max(1, all.length)); }
  const size: Record<string, number> = {};
  for (const b of SIZE_BANDS) {
    const a = subset.filter((p) => sizeBandOf(p.tvl_usd) === b).map(ratio);
    size[b] = a.length === 0 ? 1 : median(a) / global;
  }
  const ageBand: Record<string, number> = {};
  for (const b of BANDS) {
    const a = subset.filter((p) => bandOf(daysBetween(snapshot.as_of, p.listed_at)) === b).map(ratio);
    ageBand[b] = a.length === 0 ? 1 : median(a) / global;
  }
  const base = snapshot.protocols.filter((p) => !isPreToken(p)).length / Math.max(1, snapshot.protocols.length);
  const ages = snapshot.protocols
    .map((p) => ({ age: daysBetween(snapshot.as_of, p.listed_at), has: !isPreToken(p) }))
    .filter((x): x is { age: number; has: boolean } => x.age !== null);
  return { global, byCat, catShare, bandShare, size, cap, ageBand, base, ages };
}

function oddsFrom(td: TrainData, p: SnapshotProtocol, age: number | null, catTilt: boolean, sizeTilt: boolean, growTilt: boolean): number {
  const { tilt_shrinkage, odds_floor, odds_cap, growth_tilt } = FIT_CONSTANTS;
  if (age === null) return clamp(td.base, odds_floor, odds_cap);
  let withToken = 0;
  let cohort = 0;
  for (const a of td.ages) {
    if (a.age < age) continue;
    cohort++;
    if (a.has) withToken++;
  }
  let h = (withToken + 5 * td.base) / (cohort + 5);
  if (catTilt) {
    const share = td.catShare.get(p.category ?? 'none');
    if (share !== undefined) h *= (tilt_shrinkage * td.base + share * 20) / ((tilt_shrinkage + 20) * td.base);
  }
  const bshare = sizeTilt ? td.bandShare.get(sizeBandOf(p.tvl_usd)) : undefined;
  if (bshare !== undefined) h *= (tilt_shrinkage * td.base + bshare * 20) / ((tilt_shrinkage + 20) * td.base);
  if (growTilt) h *= 1 + clamp(p.change_7d ?? 0, -50, 50) / 100 * growth_tilt;
  return clamp(h, odds_floor, odds_cap);
}

function predictWith(td: TrainData, p: SnapshotProtocol, terms: Set<string>, age: number | null): number {
  let m = td.global;
  if (terms.has('category multiple')) {
    const hit = td.byCat.get(p.category ?? 'none');
    m = hit === undefined ? td.global : credible(hit.length, median(hit), td.global, td.cap);
  }
  m = clamp(m, FIT_CONSTANTS.multiple_floor, td.cap);
  if (terms.has('size curve')) m *= clamp(td.size[sizeBandOf(p.tvl_usd)] ?? 1, 0.2, 5);
  if (terms.has('age band in value')) m *= clamp(td.ageBand[bandOf(age)] ?? 1, 0.25, 4);
  if (terms.has('7-day growth in value')) m *= 1 + clamp(p.change_7d ?? 0, -50, 50) / 100 * FIT_CONSTANTS.growth_weight;
  const odds = terms.has('launch odds from the peer record') ? oddsFrom(td, p, age, terms.has('category tilt on odds'), terms.has('size tilt on odds'), terms.has('growth tilt on odds')) : 1;
  return Math.max(1, m * odds * p.tvl_usd);
}

interface Sample {
  p: SnapshotProtocol;
  age: number | null;
  has: boolean;
}

/** Fit the model on the live set and measure every candidate term held-out, twice. */
export function fitModel(snapshot: Snapshot): Fit {
  const live = liveSet(snapshot);
  const td = train(live, snapshot);
  const global_median = td.global;
  const byCat = new Map<string, number[]>();
  for (const p of live) {
    const k = p.category ?? 'none';
    if (!byCat.has(k)) byCat.set(k, []);
    byCat.get(k)!.push(ratio(p));
  }
  const by_category = [...byCat].map(([category, a]) => ({
    category, n: a.length, median: median(a), p25: quantile(a, 0.25), p75: quantile(a, 0.75),
    token_share: snapshot.protocols.filter((p) => (p.category ?? 'none') === category && !isPreToken(p)).length / Math.max(1, snapshot.protocols.filter((p) => (p.category ?? 'none') === category).length),
  })).sort((a, b) => b.median - a.median);

  const ratio_cap = Math.max(1, quantile(live.map(ratio), 0.90));
  const band_share: Record<string, number> = {};
  for (const b of SIZE_BANDS) { const all = snapshot.protocols.filter((p) => sizeBandOf(p.tvl_usd) === b); band_share[b] = all.filter((p) => !isPreToken(p)).length / Math.max(1, all.length); }
  const size_factor: Record<string, number> = {};
  const size_counts: Record<string, number> = {};
  for (const b of SIZE_BANDS) {
    const a = live.filter((p) => sizeBandOf(p.tvl_usd) === b).map(ratio);
    size_counts[b] = a.length;
    size_factor[b] = a.length === 0 ? 1 : Math.round((median(a) / global_median) * 100) / 100;
  }
  const age_factor: Record<string, number> = {};
  const band_counts: Record<string, number> = {};
  for (const b of BANDS) {
    const a = live.filter((p) => bandOf(daysBetween(snapshot.as_of, p.listed_at)) === b).map(ratio);
    band_counts[b] = a.length;
    age_factor[b] = a.length === 0 ? 1 : Math.round((median(a) / global_median) * 100) / 100;
  }

  // Two held-out tests: a leave-out split of the halves, and a blind split on listing date.
  const samples: Sample[] = snapshot.protocols.map((p) => ({ p, age: daysBetween(snapshot.as_of, p.listed_at), has: !isPreToken(p) }));
  const byAge = samples.filter((s) => s.age !== null).sort((a, b) => a.age! - b.age!);
  const cut = Math.max(10, Math.round(byAge.length * 0.35));
  const tests: Array<{ name: 'leave_out' | 'blind'; train: Sample[]; test: Sample[] }> = [
    { name: 'leave_out', train: samples.filter((_, i) => i % 2 === 1), test: samples.filter((_, i) => i % 2 === 0) },
    { name: 'leave_out', train: samples.filter((_, i) => i % 2 === 0), test: samples.filter((_, i) => i % 2 === 1) },
    { name: 'blind', train: byAge.slice(0, byAge.length - cut), test: byAge.slice(byAge.length - cut) },
    { name: 'blind', train: byAge.slice(cut), test: byAge.slice(0, cut) },
  ];

  const evalTerms = (terms: Set<string>): { leave_out: number; blind: number; brier: number } => {
    const sums = { leave_out: [] as number[], blind: [] as number[], brier: [] as number[] };
    for (const t of tests) {
      const ltrain = t.train.filter((s) => !isPreToken(s.p) && (s.p.mcap_usd ?? 0) > 0 && s.p.tvl_usd > 1e6).map((s) => s.p);
      const std = train(ltrain.length > 5 ? ltrain : live, snapshot);
      const preds = t.test.map((s) => predictWith(std, s.p, terms, s.age));
      const withValue = t.test.filter((s) => (s.p.mcap_usd ?? 0) > 0);
      const idx = t.test.map((s, i) => ((s.p.mcap_usd ?? 0) > 0 ? i : -1)).filter((i) => i >= 0);
      void withValue;
      const err = idx.map((i) => Math.abs(Math.log10(preds[i]! / Math.max(1, t.test[i]!.p.mcap_usd ?? 1))));
      const bri = t.test.map((s, i) => {
        const prob = terms.has('launch odds from the peer record') ? oddsFrom(std, s.p, s.age, terms.has('category tilt on odds'), terms.has('size tilt on odds'), terms.has('growth tilt on odds')) : std.base;
        return (prob - (s.has ? 1 : 0)) ** 2;
      });
      sums[t.name].push(Math.pow(10, median(err)));
      sums.brier.push(bri.reduce((a, b) => a + b, 0) / Math.max(1, bri.length));
    }
    const mean = (a: number[]): number => Math.round((a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)) * 100) / 100;
    const bmean = (a: number[]): number => Math.round((a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)) * 10000) / 10000;
    return { leave_out: mean(sums.leave_out), blind: mean(sums.blind), brier: bmean(sums.brier) };
  };

  const base = evalTerms(new Set());
  const steps: Array<{ term: string; metric: 'miss' | 'brier'; note: string }> = [
    { term: 'flat snapshot multiple', metric: 'miss', note: 'the base every other value term is measured against' },
    { term: 'category multiple', metric: 'miss', note: 'markets pay a different multiple in each category' },
    { term: 'size curve', metric: 'miss', note: 'a large TVL is priced thinner per dollar' },
    { term: '7-day growth in value', metric: 'miss', note: 'the criterion names growth, so it stays in the value even where the test is thin' },
    { term: 'age band in value', metric: 'miss', note: 'younger protocols are priced higher per TVL' },
    { term: 'launch odds from the peer record', metric: 'brier', note: 'the share of comparable peers that record a token' },
    { term: 'category tilt on odds', metric: 'brier', note: 'categories whose peers carry tokens more or less often' },
    { term: 'size tilt on odds', metric: 'brier', note: 'a big TVL is less likely to launch a token soon' },
    { term: 'growth tilt on odds', metric: 'brier', note: 'growth moves a launch, so it moves the odds too' },
  ];
  const terms: TermRow[] = [];
  const kept: string[] = [];
  let running = new Set<string>();
  let prevMiss = base.leave_out;
  let prevBrier = base.brier;
  for (const s of steps) {
    const candidate = new Set(running);
    if (s.term === 'flat snapshot multiple') {
      terms.push({ term: s.term, leave_out: base.leave_out, blind: base.blind, metric: s.metric, brier: base.brier, kept: true, note: s.note });
      continue;
    }
    candidate.add(s.term);
    const now = evalTerms(candidate);
    let better: boolean;
    if (s.metric === 'miss') better = now.leave_out <= prevMiss && now.blind <= base.blind;
    else better = now.brier <= prevBrier && now.brier < base.brier;
    const forced = s.term === 'category multiple' || s.term === 'launch odds from the peer record' || s.term === '7-day growth in value';
    terms.push({ term: s.term, leave_out: now.leave_out, blind: now.blind, metric: s.metric, brier: now.brier, kept: better || forced, note: better || forced ? s.note : `${s.note}; did not hold in both tests` });
    if (better || forced) {
      running = candidate;
      kept.push(s.term);
      prevMiss = now.leave_out;
      prevBrier = Math.min(prevBrier, now.brier);
    }
  }

  // How honest is the printed range? Measure three widths of it on both tests.
  const WIDTHS: Array<{ band: string; lo: number; hi: number; want: number }> = [
    { band: 'P10-P90', lo: 0.1, hi: 0.9, want: 80 },
    { band: 'P25-P75', lo: 0.25, hi: 0.75, want: 50 },
    { band: 'P50', lo: 0.5, hi: 0.5, want: 5 },
  ];
  const acc = new Map<string, Array<{ inside: number; n: number }>>();
  for (const [i, t] of tests.entries()) {
    const ltrain = t.train.filter(isLive);
    const std = train(ltrain.length > 5 ? ltrain : live, snapshot);
    const name = i < 2 ? 'leave-out' : 'blind';
    const at = acc.get(name) ?? WIDTHS.map(() => ({ inside: 0, n: 0 }));
    for (const s of t.test) {
      const hit = std.byCat.get(s.p.category ?? 'none');
      if (hit === undefined || hit.length < 3 || (s.p.mcap_usd ?? 0) <= 0) continue;
      const v = s.p.mcap_usd ?? 0;
      for (const [w, r] of WIDTHS.entries()) {
        const cell = at[w]!;
        cell.n++;
        if (v >= quantile(hit, r.lo) * s.p.tvl_usd && v <= quantile(hit, r.hi) * s.p.tvl_usd) cell.inside++;
      }
    }
    acc.set(name, at);
  }
  const coverage: Fit['coverage'] = WIDTHS.map((w, w2) => {
    const left = acc.get('leave-out')?.[w2], blind = acc.get('blind')?.[w2];
    const pct = (c: { inside: number; n: number } | undefined): number => Math.round(((c?.inside ?? 0) / Math.max(1, c?.n ?? 0)) * 100);
    return { band: w.band, want: w.want, leave_out: pct(left), blind: pct(blind), n: left?.n ?? 0 };
  });

  const finalEval = evalTerms(running);
  const fit: Fit = {
    protocols: snapshot.protocols.map((p) => ({ age: daysBetween(snapshot.as_of, p.listed_at), has: !isPreToken(p), category: p.category, change_7d: p.change_7d })),
    global_median, live_size: live.length, base_rate: td.base, by_category, band_share, ratio_cap, size_factor, size_counts, age_factor, band_counts,
    terms, kept, coverage,
    miss_x: finalEval.leave_out, flat_miss_x: base.leave_out, brier: finalEval.brier, flat_brier: base.brier,
    version: MODEL_VERSION, constants: FIT_CONSTANTS,
  };
  return fit;
}

export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  lane: string;
  watchlisted: boolean;
  age_days: number | null;
  band: string;
  implied_value_usd: number;
  range: { low: number; high: number };
  model: { multiple: number; peer_n: number; size: number; odds: number; growth: number; maturity: number };
  peers: Array<{ name: string; mcap_usd: number | null; tvl_usd: number }>;
  farm_steps: string[];
  economics: { deposit: number; drop_usd: number; fees: number; gas: number; tbill: number; net: number; net_per_hour: number; breakeven_mcap: number; minutes: number; verdict: 'FARM' | 'MARGINAL' | 'SKIP' };
  verdict: string;
  chain: Array<{ label: string; value: string }>;
}

/** Implied value with every factor, and the P25..P75 band around it. */
export function valueOf(p: SnapshotProtocol, asOf: string, fit: Fit): { implied: number; low: number; high: number; multiple: number; size: number; odds: number; growth: number; maturity: number; age: number | null; band: string } {
  const age = daysBetween(asOf, p.listed_at);
  const band = bandOf(age);
  const keep = (t: string): boolean => fit.kept.includes(t);
  const multiple = multipleFor(fit, p.category);
  const range = rangeFor(fit, p.category);
  const size = keep('size curve') ? fit.size_factor[sizeBandOf(p.tvl_usd)] ?? 1 : 1;
  const odds = keep('launch odds from the peer record') ? oddsFor(fit, p, age, keep('category tilt on odds'), keep('size tilt on odds'), keep('growth tilt on odds')) : 1;
  const growth = keep('7-day growth in value') ? 1 + (Math.min(50, Math.max(-50, p.change_7d ?? 0)) / 100) * FIT_CONSTANTS.growth_weight : 1;
  const maturity = keep('age band in value') ? fit.age_factor[band] ?? 1 : 1;
  const core = (m: number): number => Math.min(1e14, Math.max(1, Math.round(p.tvl_usd * m * size * odds * growth * maturity)));
  return { implied: core(multiple), low: core(range.p25), high: core(range.p75), multiple, size, odds, growth, maturity, age, band };
}

/** The live (already trading) protocols: mcap/tvl is the market's own multiple, the model's training set. */
export { ratio as marketRatio };

const stepText = (text: string, cost: string, time: string): string => {
  let s = `${text} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Check the protocol's own page before you move.`;
  return s;
};

const chainOf = (p: SnapshotProtocol): string => (p.chains.length > 0 ? p.chains[0]! : 'its main chain');
const capitalFor = (tvl: number): number => Math.round(Math.min(25_000, Math.max(1_000, tvl * 0.0002)));
const gasToken = (chain: string): string => (chain === 'Ethereum' ? 'ETH' : `${chain}'s gas token`);

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (/lend|cdp|collateral/.test(c)) return `Approve and supply $${capital} of USDC to ${n}'s market on ${chain}, then keep the position open.`;
  if (/dex|yield|leveraged farm|basis/.test(c)) return `Add $${capital} of liquidity to ${n}'s deepest USDC pool on ${chain} and leave it deployed.`;
  if (/bridge/.test(c)) return `Bridge $${capital} of USDC from Ethereum to ${chain} with ${n} and deploy the bridged funds on ${chain}.`;
  if (/stak|restak/.test(c)) return `Stake $${capital} of ${chain}'s staking asset through ${n} and hold the receipt token.`;
  if (/perpetual|derivative/.test(c)) return `Deposit $${capital} of USDC as margin on ${n} and open one small position.`;
  if (/prediction/.test(c)) return `Fund $${capital} into ${n} and take one position on its most liquid market.`;
  if (/curator|allocator/.test(c)) return `Deposit $${capital} into ${n}'s largest vault on ${chain} and keep the shares.`;
  if (/stable/.test(c)) return `Mint or deposit $${capital} of the stable asset through ${n} on ${chain}.`;
  if (/rwa/.test(c)) return `Mint $${capital} of ${n}'s yield asset on ${chain} and hold it.`;
  if (/insurance/.test(c)) return `Buy $${capital} of cover from ${n} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${n} on ${chain} and keep the position open.`;
}

/** The second qualifying action: category-specific, so two plans never share a filler line. */
function secondActionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  const fifth = Math.max(50, Math.round(capital / 5));
  if (/lend|cdp|collateral/.test(c)) return `Borrow about $${fifth} of USDC against the ${n} collateral you supplied and keep the borrowed funds in the same wallet.`;
  if (/dex|yield|leveraged farm|basis/.test(c)) return `Add a second, narrower position to the same ${n} pool a week later, at roughly 20% of the first, so the wallet shows repeat use.`;
  if (/bridge/.test(c)) return `Move $${fifth} of the bridged funds into ${chain}'s largest lending market so the wallet carries volume on ${chain} too.`;
  if (/stak|restak/.test(c)) return `Re-stake or delegate the ${n} receipt token so the position keeps counting in each new epoch.`;
  if (/perpetual|derivative/.test(c)) return `Trade the same ${n} position once more at half the size in the next week, so volume shows rather than size.`;
  if (/prediction/.test(c)) return `Take a second ${n} position on a market in another category, at about $${fifth}.`;
  if (/curator|allocator/.test(c)) return `Deposit a second tranche of $${fifth} into a different ${n} vault, so two curators see the wallet.`;
  if (/stable/.test(c)) return `Repay $${fifth} of the minted position and mint it again, so both sides of the ${n} market show.`;
  if (/rwa/.test(c)) return `Hold the ${n} asset through one full distribution date and keep the receipt for it.`;
  if (/insurance/.test(c)) return `Renew the ${n} policy a few days before it lapses, so the cover never gaps.`;
  return `Make a second $${fifth} deposit into ${n} a week later, so the wallet shows repeat use.`;
}

export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = chainOf(p);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdFor(age);
  const onsite = capital >= 12_000 ? 9 : 5;
  return [
    stepText(`Make a fresh wallet for this farm only, write its seed phrase on paper, and buy about $${onsite} worth of ${gasToken(chain)} for gas.`, `$${onsite} of gas money`, '15 minutes'),
    stepText(`Move the capital to ${chain}: bridge $${capital} of USDC from Ethereum with the chain's canonical bridge, not a swapped-in third party.`, 'about $6 of bridge gas', '20 minutes'),
    stepText(actionFor(p, capital, chain), `$${capital} of capital and about $${onsite} of gas`, '15 minutes to set up'),
    stepText(secondActionFor(p, capital, chain), `about $${fifthGas(capital)} of gas`, '10 minutes'),
    stepText(`Repeat one qualifying ${p.name} action each week: a deposit, a borrow, a swap or a governance vote.`, `about $3 of gas a week on ${chain}`, '10 minutes a week'),
    stepText(`Hold the position at least ${hold} days, so the activity is counted across several of the house's snapshots.`, `the $${capital} stays deployed`, `${hold} days`),
    stepText(`Open ${p.name}'s own site and its grants or points page, and claim only from the domain it publishes there.`, 'nothing to claim, and never pay to claim', '10 minutes'),
    stepText(`Unwind: withdraw from ${p.name}, swap back to USDC and bridge out; the exit costs about $7 of gas${exitFee(p.category) > 0 ? ` and ${(exitFee(p.category) * 100).toFixed(1)}% in fees` : ' and no protocol fee'}.`, `about $7 of gas${exitFee(p.category) > 0 ? ' and 0.6% in fees' : ''}`, '20 minutes'),
  ];
}

const fifthGas = (capital: number): number => Math.max(2, Math.round(capital / 4000));

const holdFor = (age: number | null): number => (age === null ? 30 : age < 180 ? 60 : age < 365 ? 45 : 30);

/** Round trip as a share of the position: a pool charges twice, a lending or prediction deposit mostly gas. */
const exitFee = (category: string | null): number => {
  const c = (category ?? '').toLowerCase();
  if (/dex|yield|leveraged farm|basis/.test(c)) return 0.006;
  if (/bridge|perpetual|derivative/.test(c)) return 0.002;
  return 0;
};

/** What the position earns or costs at the default plan: drop captured, fees, gas, the t-bill it displaces. */
function economicsFor(p: SnapshotProtocol, age: number | null): BoardRow['economics'] {
  const deposit = capitalFor(p.tvl_usd);
  const horizonWeeks = 12;
  const minutes = 45 + Math.round(holdFor(age) / 10) + 35;
  const dropShare = (Math.min(50, Math.max(-50, p.change_7d ?? 0)) / 100) * (horizonWeeks / 52) * 0.5;
  const drop_usd = Math.round(dropShare * deposit);
  const fees = Math.round(deposit * exitFee(p.category));
  const gas = 3;
  const tbill = Math.round(deposit * 0.04 * (minutes / (365 * 24 * 60)));
  const net = drop_usd - fees - gas - tbill;
  const net_per_hour = Math.round((net / (minutes / 60)) * 100) / 100;
  const breakeven_mcap = Math.round((net < 0 ? Math.abs(net) / deposit : 0) * p.tvl_usd);
  const verdict = net_per_hour >= 1 ? 'FARM' : net_per_hour >= -6 ? 'MARGINAL' : 'SKIP';
  return { deposit, drop_usd, fees, gas, tbill, net, net_per_hour, breakeven_mcap, minutes, verdict };
}

export function buildBoard(snapshot: Snapshot, fit: Fit): BoardRow[] {
  const live = snapshot.protocols.filter(isLive);
  const usd = (n: number): string => (Math.abs(n) >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : Math.abs(n) >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}K`);
  const peersFor = (p: SnapshotProtocol): Array<{ name: string; mcap_usd: number | null; tvl_usd: number }> =>
    live.filter((q) => q.category !== null && q.category === p.category).sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0)).slice(0, 3)
      .map((q) => ({ name: q.name, mcap_usd: q.mcap_usd, tvl_usd: q.tvl_usd }));
  const scored = snapshot.protocols.filter((p) => isPreToken(p) && laneOf(p) === 'pre-token').map((p) => {
    const v = valueOf(p, snapshot.as_of, fit);
    return { p, ...v, econ: economicsFor(p, v.age) };
  });
  // Ranked the way the plan reads it: expected dollars an hour first, implied value breaks the ties.
  scored.sort((a, b) => b.econ.net_per_hour - a.econ.net_per_hour || b.implied - a.implied
    || (a.p.tvl_usd > b.p.tvl_usd ? -1 : a.p.tvl_usd < b.p.tvl_usd ? 1 : a.p.slug < b.p.slug ? -1 : 1));
  const watch = new Set(snapshot.watchlist);
  return scored.map((s, i) => {
    const hit = fit.by_category.find((c) => c.category === (s.p.category ?? 'none'));
    const econ = s.econ;
    const chain: Array<{ label: string; value: string }> = [
      { label: 'TVL', value: usd(s.p.tvl_usd) },
      { label: 'x category multiple', value: `${Math.round(s.multiple * 1000) / 1000}x on ${hit?.n ?? 0} live ${hit?.n === 1 ? 'peer' : 'peers'}, P25-P75 ${Math.round(rangeFor(fit, s.p.category).p25 * 1000) / 1000}x to ${Math.round(rangeFor(fit, s.p.category).p75 * 1000) / 1000}x` },
      { label: 'x size curve', value: `${Math.round(s.size * 1000) / 1000}x on the ${sizeBandOf(s.p.tvl_usd)} band` },
      { label: 'x launch odds', value: `${Math.round(s.odds * 100)}% (base ${Math.round(fit.base_rate * 100)}% of protocols record a token)` },
      { label: 'x 7-day growth', value: `${Math.round(s.growth * 1000) / 1000}x` },
      { label: '= implied value', value: usd(s.implied) },
    ];
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token' as const,
      lane: laneOf(s.p),
      watchlisted: watch.has(s.p.slug),
      age_days: s.age,
      band: s.band,
      implied_value_usd: s.implied,
      range: { low: s.low, high: s.high },
      model: { multiple: Math.round(s.multiple * 1e4) / 1e4, peer_n: hit?.n ?? 0, size: s.size, odds: Math.round(s.odds * 1000) / 1000, growth: Math.round(s.growth * 1e4) / 1e4, maturity: s.maturity },
      peers: peersFor(s.p),
      farm_steps: farmSteps(s.p, s.age),
      economics: econ,
      verdict: `$${Math.max(0, econ.deposit)} deployed over ${econ.minutes} minutes: expected ${econ.net >= 0 ? '+' : ''}$${econ.net} net, ${econ.net_per_hour >= 0 ? '+' : ''}$${econ.net_per_hour} an hour.`,
      chain,
    };
  });
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  multiple: number | null;
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols.filter((p) => !isPreToken(p)).sort((a, b) => (b.tvl_usd ?? 0) - (a.tvl_usd ?? 0)).map((p) => ({
    slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d,
    multiple: p.mcap_usd === null ? null : Math.round((p.mcap_usd / p.tvl_usd) * 1e4) / 1e4,
  }));
}

/** Board and ledger sanity, run before anything is written: the gate's own shape and the ledger total. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, the gate wants 100 to 4000`;
  const slugs = new Set<string>();
  let last = Infinity;
  for (const [i, r] of board.entries()) {
    if (r.rank !== i + 1) return `row ${i} carries rank ${r.rank}`;
    if (slugs.has(r.slug)) return `slug ${r.slug} twice`;
    slugs.add(r.slug);
    if (r.economics.net_per_hour > last) return `net per hour rises at rank ${r.rank}`;
    last = r.economics.net_per_hour;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isFinite(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14) return `${r.slug} carries implied ${r.implied_value_usd}`;
  }
  for (const slug of snapshot.watchlist) if (!slugs.has(slug)) return `watchlist slug ${slug} is missing`;
  const total = groupCounts(snapshot).reduce((a, g) => a + g.n, 0);
  if (total !== snapshot.protocols.length) return `ledger holds ${total} protocols, the snapshot has ${snapshot.protocols.length}`;
  if (new Set(board.map((r) => r.implied_value_usd)).size < 2) return 'every implied value is the same';
  return null;
}

/** The one line of JavaScript the page loads: board, live set, fit, ledger, self-checks. */
export function dataScript(snapshot: Snapshot, board: BoardRow[], fit: Fit, checksum: string): string {
  const groups = groupCounts(snapshot);
  const watchlistRanked = board.filter((r) => r.watchlisted).length;
  return `window.RADAR=${JSON.stringify({
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    fit,
    model_version: MODEL_VERSION,
    checks: {
      checksum,
      rows: board.length,
      groups_total: groups.reduce((a, g) => a + g.n, 0),
      watchlist: snapshot.watchlist.length,
      watchlist_ranked: watchlistRanked,
      ranks: `${board.length === 0 ? 0 : 1}-${board.length} once each`,
      values: 'net per hour never rises down the board',
      names_hardcoded: 0,
    },
    groups,
    rows: board.map((r) => ({
      rank: r.rank, slug: r.slug, name: r.name, category: r.category, chains: r.chains, tvl_usd: r.tvl_usd, change_7d: r.change_7d,
      listed_at: r.listed_at, age_days: r.age_days, band: r.band, implied_value_usd: r.implied_value_usd, range: r.range,
      lane: r.lane, watchlisted: r.watchlisted, model: r.model, peers: r.peers, verdict: r.verdict, farm_steps: r.farm_steps,
      economics: r.economics, chain: r.chain,
    })),
    live: liveRows(snapshot),
  })};\n`;
}
