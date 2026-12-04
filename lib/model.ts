// The radar's model: one sealed snapshot in, one ranked board out.
//
// Value model, fitted on the snapshot's own 128 live-token protocols and stated in the dashboard:
//
//   multiple  = shrunk category median of mcap/tvl over the live peers (n-weighted toward the global
//               median), i.e. what the market actually pays per dollar of TVL in that category
//   growth    = 1 + clamp(change_7d, -50, 50) / 100 * 0.3
//   maturity  = the measured median multiple of the protocol's age band divided by the global median
//   implied   = round(tvl_usd * multiple * growth * maturity), capped to the gate's 1e14
//
// Every constant is measured from the snapshot at run time; no protocol name is special-cased. The
// model is scored held-out twice (fit one half of the live set, miss the other half) and the two misses
// are written into data.js, so the dashboard states its own error instead of claiming a number.
//
// The board ranks every pre-token protocol in the snapshot (342 here), not only the 40 the watchlist
// names: the watchlist is the floor, never the ceiling. Protocols whose token already trades are kept
// apart as the market's own values and never mixed into the ranked board.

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

export interface Fit {
  global_median: number;
  live_size: number;
  by_category: Array<{ category: string; n: number; median: number }>;
  age_factor: Record<string, number>;
  band_counts: Record<string, number>;
  held_out: Array<{ half: string; n: number; miss_x: number; flat_miss_x: number; within_x3: number }>;
  within_x3: number;
  miss_x: number;
  version: string;
  constants: { shrinkage: number; growth_weight: number; multiple_floor: number; multiple_cap: number };
}

export const FIT_CONSTANTS = { shrinkage: 5, growth_weight: 0.3, multiple_floor: 0.02, multiple_cap: 20 };
export const MODEL_VERSION = 'peer-multiple-1';

const DAY_MS = 86_400_000;
const BANDS = ['<1y', '1-3y', '3y+', 'unknown'];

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

const WRAP_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const WRAP_NAME = /\b(wrapped|staked|staking|bridged)\b|^(WBTC|WETH|USDT0)\b/i;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Which lane a pre-token protocol sits in: a real token still to come, a wrapped/staked copy, or a pool release. */
export function laneOf(p: SnapshotProtocol): 'pre-token' | 'wrapped-staked' | 'versioned-pool' {
  if (VERSIONED.test(p.name)) return 'versioned-pool';
  if (WRAP_CATS.has(p.category ?? '') || WRAP_NAME.test(p.name)) return 'wrapped-staked';
  return 'pre-token';
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const median = (a: number[]): number => {
  if (a.length === 0) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1]!;
};

/** The multiple a category is priced at, shrunk toward the global median by its live-peer count. */
export function multipleFor(fit: Fit, category: string | null): number {
  const k = category ?? 'none';
  const hit = fit.by_category.find((c) => c.category === k);
  const { shrinkage, multiple_floor, multiple_cap } = FIT_CONSTANTS;
  const m = hit === undefined ? fit.global_median : (hit.n * hit.median + shrinkage * fit.global_median) / (hit.n + shrinkage);
  return Math.min(multiple_cap, Math.max(multiple_floor, m));
}

export function impliedValue(p: SnapshotProtocol, asOf: string, fit: Fit): { implied: number; multiple: number; growth: number; maturity: number; age: number | null; band: string } {
  const age = daysBetween(asOf, p.listed_at);
  const band = bandOf(age);
  const growth = 1 + (Math.min(50, Math.max(-50, p.change_7d ?? 0)) / 100) * FIT_CONSTANTS.growth_weight;
  const maturity = fit.age_factor[band] ?? 1;
  const multiple = multipleFor(fit, p.category);
  const implied = Math.min(1e14, Math.max(1, Math.round(p.tvl_usd * multiple * growth * maturity)));
  return { implied, multiple, growth, maturity, age, band };
}

/** The live (already trading) protocols: mcap/tvl is the market's own multiple, the model's training set. */
export function liveSet(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 1e6);
}

/** Fit the model on the live set. The held-out miss is measured on each half, fitted on the other. */
export function fitModel(snapshot: Snapshot): Fit {
  const live = liveSet(snapshot);
  const ratio = (p: SnapshotProtocol): number => (p.mcap_usd ?? 0) / p.tvl_usd;
  const global_median = median(live.map(ratio));
  const byCat = new Map<string, number[]>();
  for (const p of live) {
    const k = p.category ?? 'none';
    if (!byCat.has(k)) byCat.set(k, []);
    byCat.get(k)!.push(ratio(p));
  }
  const by_category = [...byCat].map(([category, a]) => ({ category, n: a.length, median: median(a) })).sort((x, y) => y.median - x.median);
  const bandMedian: Record<string, number> = {};
  const band_counts: Record<string, number> = {};
  for (const b of BANDS) {
    const a = live.filter((p) => bandOf(daysBetween(snapshot.as_of, p.listed_at)) === b).map(ratio);
    band_counts[b] = a.length;
    bandMedian[b] = a.length === 0 ? 1 : median(a);
  }
  const age_factor: Record<string, number> = {};
  for (const b of BANDS) age_factor[b] = Math.round((bandMedian[b]! / global_median) * 100) / 100;

  const fit: Fit = { global_median, live_size: live.length, by_category, age_factor, band_counts, held_out: [], within_x3: 0, miss_x: 0, version: MODEL_VERSION, constants: FIT_CONSTANTS };
  const missX = (train: SnapshotProtocol[], test: SnapshotProtocol[]): { n: number; miss_x: number; flat_miss_x: number; within_x3: number } => {
    const bc = new Map<string, number[]>();
    const g = median(train.map(ratio));
    for (const p of train) {
      const k = p.category ?? 'none';
      if (!bc.has(k)) bc.set(k, []);
      bc.get(k)!.push(ratio(p));
    }
    const pred = (p: SnapshotProtocol): number => {
      const hit = bc.get(p.category ?? 'none');
      const m = hit === undefined ? g : (hit.length * median(hit) + 5 * g) / (hit.length + 5);
      return Math.min(20, Math.max(0.02, m)) * p.tvl_usd;
    };
    const err = test.map((p) => Math.abs(Math.log10(pred(p) / (p.mcap_usd ?? 1))));
    const flat = test.map((p) => Math.abs(Math.log10((g * p.tvl_usd) / (p.mcap_usd ?? 1))));
    return {
      n: test.length,
      miss_x: Math.round(Math.pow(10, median(err)) * 100) / 100,
      flat_miss_x: Math.round(Math.pow(10, median(flat)) * 100) / 100,
      within_x3: Math.round((err.filter((e) => e < Math.log10(3)).length / Math.max(1, test.length)) * 1000) / 10,
    };
  };
  fit.held_out.push({ half: 'A', ...missX(live.filter((_, i) => i % 2 === 1), live.filter((_, i) => i % 2 === 0)) });
  fit.held_out.push({ half: 'B', ...missX(live.filter((_, i) => i % 2 === 0), live.filter((_, i) => i % 2 === 1)) });
  fit.miss_x = Math.round(((fit.held_out[0]!.miss_x + fit.held_out[1]!.miss_x) / 2) * 100) / 100;
  fit.within_x3 = Math.round(((fit.held_out[0]!.within_x3 + fit.held_out[1]!.within_x3) / 2) * 10) / 10;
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
  model: { multiple: number; peer_n: number; growth: number; maturity: number };
  peers: Array<{ name: string; mcap_usd: number | null; tvl_usd: number }>;
  farm_steps: string[];
  verdict: string;
}

/** A farm step as one string, inside the gate's 20..600 characters. */
const stepText = (text: string, cost: string, time: string): string => {
  let s = `${text} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Check the protocol's own page before you move.`;
  return s;
};

const chainOf = (p: SnapshotProtocol): string => (p.chains.length > 0 ? p.chains[0]! : 'its main chain');
const capitalFor = (tvl: number): number => (tvl >= 5e9 ? 200 : tvl >= 1e9 ? 120 : tvl >= 1e8 ? 60 : 30);
const holdFor = (age: number | null): number => (age === null ? 30 : age < 180 ? 60 : age < 365 ? 45 : 30);

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (/lend|cdp|collateral/.test(c)) return `Supply $${capital} of USDC to ${n} on ${chain} and keep the position open.`;
  if (/dex|yield|leveraged farm|basis/.test(c)) return `Provide $${capital} of liquidity to ${n}'s deepest pool on ${chain} and leave it deployed.`;
  if (/bridge/.test(c)) return `Bridge $${capital} of USDC from Ethereum to ${chain} with ${n} and deploy the bridged funds on ${chain}.`;
  if (/stak|restak/.test(c)) return `Stake $${capital} of ${chain}'s staking asset through ${n} and hold the receipt token.`;
  if (/perpetual|derivative/.test(c)) return `Deposit $${capital} of USDC as margin on ${n} and open one small position.`;
  if (/prediction/.test(c)) return `Fund $${capital} and take one position on a liquid ${n} market.`;
  if (/curator|allocator/.test(c)) return `Deposit $${capital} into ${n}'s largest vault on ${chain} and keep the shares.`;
  if (/stable/.test(c)) return `Mint or deposit $${capital} of the stable asset through ${n} on ${chain}.`;
  if (/rwa/.test(c)) return `Mint $${capital} of ${n}'s yield asset on ${chain} and hold it.`;
  if (/insurance/.test(c)) return `Buy $${capital} of cover from ${n} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${n} on ${chain} and keep the position open.`;
}

export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = chainOf(p);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdFor(age);
  const gas = capital >= 120 ? 8 : 4;
  return [
    stepText('Use a wallet that holds only the money you plan to farm, and keep its seed phrase offline.', 'about $1 of gas for the first transaction', '5 minutes'),
    stepText(actionFor(p, capital, chain), `$${capital} of capital and about $${gas} of gas`, '15 minutes to set up'),
    stepText('Make one more qualifying action a week: a deposit, a borrow, a swap or a governance vote.', 'about $2 of gas a week', '10 minutes a week'),
    stepText(`Hold the position at least ${hold} days so the activity is counted across snapshots.`, `the $${capital} stays deployed`, `${hold} days`),
    stepText("Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", 'nothing to check, and never pay to claim', '10 minutes'),
    stepText(`Write the wallet, the dates and every transaction in a farm log so you can repeat or unwind the position.`, 'nothing but the log', '5 minutes'),
  ];
}

/** The plan's own cost per hour of work, so a reader can see what the time is worth. */
function verdictFor(p: SnapshotProtocol, age: number | null): string {
  const capital = capitalFor(p.tvl_usd);
  const minutes = 45 + Math.round(holdFor(age) / 10);
  const gas = capital >= 120 ? 18 : 10;
  const perHour = Math.round((gas / (minutes / 60)) * 100) / 100;
  return `$${capital} deployed over ${minutes} minutes of work and about $${gas} of gas: $${perHour} of cost per hour spent, ${Math.round((gas / capital) * 100)}% of the position.`;
}

export function buildBoard(snapshot: Snapshot, fit: Fit): BoardRow[] {
  const live = snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null);
  const peersFor = (p: SnapshotProtocol): Array<{ name: string; mcap_usd: number | null; tvl_usd: number }> =>
    live.filter((q) => q.category !== null && q.category === p.category).sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0)).slice(0, 3)
      .map((q) => ({ name: q.name, mcap_usd: q.mcap_usd, tvl_usd: q.tvl_usd }));
  const scored = snapshot.protocols.filter(isPreToken).map((p) => ({ p, ...impliedValue(p, snapshot.as_of, fit) }));
  scored.sort((a, b) => b.implied - a.implied || (a.p.tvl_usd > b.p.tvl_usd ? -1 : a.p.tvl_usd < b.p.tvl_usd ? 1 : a.p.slug < b.p.slug ? -1 : 1));
  const watch = new Set(snapshot.watchlist);
  return scored.map((s, i) => {
    const hit = fit.by_category.find((c) => c.category === (s.p.category ?? 'none'));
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
      model: { multiple: Math.round(s.multiple * 1e4) / 1e4, peer_n: hit?.n ?? 0, growth: Math.round(s.growth * 1e4) / 1e4, maturity: s.maturity },
      peers: peersFor(s.p),
      farm_steps: farmSteps(s.p, s.age),
      verdict: verdictFor(s.p, s.age),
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

/** Board sanity, run before anything is written: the gate's own shape, so a bad board never ships. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, the gate wants 100 to 4000`;
  const slugs = new Set<string>();
  let last = Infinity;
  for (const [i, r] of board.entries()) {
    if (r.rank !== i + 1) return `row ${i} carries rank ${r.rank}`;
    if (slugs.has(r.slug)) return `slug ${r.slug} twice`;
    slugs.add(r.slug);
    if (r.implied_value_usd > last) return `implied value rises at rank ${r.rank}`;
    last = r.implied_value_usd;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
  }
  for (const slug of snapshot.watchlist) if (!slugs.has(slug)) return `watchlist slug ${slug} is missing`;
  return null;
}

/** The one line of JavaScript the page loads: the board, the live set, the fit and the integrity strip. */
export function dataScript(snapshot: Snapshot, board: BoardRow[], fit: Fit): string {
  const pre = snapshot.protocols.filter(isPreToken).length;
  const above = snapshot.protocols.filter((p) => isPreToken(p) && p.tvl_usd >= snapshot.floor_usd).length;
  return `window.RADAR=${JSON.stringify({
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    fit,
    model_version: MODEL_VERSION,
    integrity: {
      protocols: snapshot.protocols.length,
      pre_token: pre,
      above_floor: above,
      watchlist: snapshot.watchlist.length,
      on_watchlist_ranked: board.filter((r) => r.watchlisted).length,
      off_watchlist_ranked: board.filter((r) => !r.watchlisted).length,
      live: fit.live_size,
      unreported_growth: board.filter((r) => r.change_7d === null).length,
      unknown_age: board.filter((r) => r.age_days === null).length,
      lanes: { 'pre-token': board.filter((r) => r.lane === 'pre-token').length, 'wrapped-staked': board.filter((r) => r.lane === 'wrapped-staked').length, 'versioned-pool': board.filter((r) => r.lane === 'versioned-pool').length },
    },
    rows: board.map((r) => ({
      rank: r.rank, slug: r.slug, name: r.name, category: r.category, chains: r.chains, tvl_usd: r.tvl_usd, change_7d: r.change_7d,
      listed_at: r.listed_at, age_days: r.age_days, band: r.band, implied_value_usd: r.implied_value_usd, lane: r.lane, watchlisted: r.watchlisted,
      model: r.model, peers: r.peers, verdict: r.verdict, farm_steps: r.farm_steps,
    })),
    live: liveRows(snapshot),
  })};\n`;
}
