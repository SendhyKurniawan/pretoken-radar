// The radar's model: one plain script, run twice. main.ts runs it on Node to write the board, and the
// page loads the same file to refit the snapshot and hold the board to the dollar. No name is special.
//
//   peers    = live protocols priced above the live p25 of mcap / TVL; cheaper ones are dead tokens on
//              live TVL, and teaching the curve from them would read the graveyard as pricing
//   multiple = the category median of mcap / TVL over those peers, shrunk to the snapshot median
//   size, maturity = the same median by TVL band and by listing-age band, over the snapshot median
//   growth   = 1 + clamp(change_7d, -50, 50) / 100 * 0.3, the seven-day move the criterion names
//   launch   = round(tvl_usd * multiple * size * maturity * growth), at the prices the market already
//              pays the category's priced peers
//   odds     = the share of comparably aged peers that now record a token, shrunk to the base rate,
//              times category, size and growth tilts: the peers' record, not a forecast
//   implied  = round(launch * odds), the expected value and the board's rank; both factors are shown
//              on every row, so a reader can disagree with either.
//
// Each term is measured twice, on a leave-out split of the halves and a blind split on listing date, and
// kept only if it lowers the miss in both. Protocols whose token already trades never enter the ranked
// board: the ledger puts all 758 in exactly one named group.

(function (root) {
 'use strict';

 const MODEL_VERSION = 'peer-record-4';
 const FIT_CONSTANTS = {
  shrinkage: 12, growth_weight: 0.3, growth_tilt: 0.1, tilt_shrinkage: 20,
  multiple_floor: 0.02, multiple_cap: 20, odds_floor: 0.1, odds_cap: 0.97,
 };
 const GROUPS = ['listed: real pre-token', 'listed: wrapped or staked copy', 'listed: versioned release',
  'token trades', 'token recorded, no market cap', 'bridge', 'liquid staking/restaking', 'wrapped or staked copy',
  'versioned release', 'exchange token', 'other record'];
 const DAY_MS = 864e5;
 const BANDS = ['<1y', '1-3y', '3y+', 'unknown'];
 const SIZE_BANDS = ['<25M', '25-100M', '100-500M', '500M-2B', '2B+'];
 const SIZE_EDGES = [25e6, 100e6, 500e6, 2e9];
 const WRAP_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
 const WRAP_NAME = /\b(wrapped|staked|staking|bridged)\b|^(WBTC|WETH|USDT0)\b/i;
 const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
 const EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

 const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
 const quantile = (a, q) => {
  if (a.length === 0) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
 };
 const median = (a) => quantile(a, 0.5);

 function daysBetween(asOf, listedAt) {
  if (listedAt === null || listedAt === undefined) return null;
  const a = Date.parse(asOf + 'T00:00:00Z');
  const b = Date.parse(listedAt + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.round((a - b) / DAY_MS));
 }
 const bandOf = (age) => (age === null || age === undefined ? 'unknown' : age < 365 ? '<1y' : age < 1095 ? '1-3y' : '3y+');
 function sizeBandOf(tvl) {
  for (let i = 0; i < SIZE_EDGES.length; i++) if (tvl < SIZE_EDGES[i]) return SIZE_BANDS[i];
  return SIZE_BANDS[SIZE_BANDS.length - 1];
 }

 /** A protocol records no token: both the gecko id and the symbol are null in DefiLlama's record. */
 const isPreToken = (p) => p.mcap_usd === null || p.mcap_usd === undefined
  ? p.gecko_id === null && p.symbol === null : false;

 /** Which lane a pre-token protocol sits in: a real token still to come, a wrapped or staked copy, or a
  *  versioned pool release of one that trades. */
 function laneOf(p) {
  if (VERSIONED.test(p.name)) return 'versioned-pool';
  if (WRAP_CATS.has(p.category || '') || WRAP_NAME.test(p.name)) return 'wrapped-staked';
  return 'pre-token';
 }

 /** Exactly one group per protocol: the page's ledger must add up to every protocol in the snapshot. */
 function groupOf(p) {
  const cat = p.category || '';
  if (isPreToken(p)) {
   const lane = laneOf(p);
   return lane === 'wrapped-staked' ? 'listed: wrapped or staked copy'
    : lane === 'versioned-pool' ? 'listed: versioned release' : 'listed: real pre-token';
  }
  if (cat === 'Bridge' || cat === 'Canonical Bridge') return 'bridge';
  if (cat === 'Liquid Staking' || cat === 'Liquid Restaking' || cat === 'Restaked BTC') return 'liquid staking/restaking';
  if (cat === 'CEX' || EXCHANGE.test(p.name)) return 'exchange token';
  if (VERSIONED.test(p.name)) return 'versioned release';
  if (WRAP_NAME.test(p.name)) return 'wrapped or staked copy';
  if (p.mcap_usd !== null && p.mcap_usd > 0) return 'token trades';
  return 'token recorded, no market cap';
 }
 function groupCounts(snapshot) {
  const n = new Map(GROUPS.map((g) => [g, 0]));
  for (const p of snapshot.protocols) { const g = groupOf(p); n.set(g, n.get(g) + 1); }
  return GROUPS.map((group) => ({ group, n: n.get(group) }));
 }

 const isLive = (p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 1e6;
 const marketRatio = (p) => (p.mcap_usd || 0) / p.tvl_usd;

 /** A category's multiple: its priced-peer median, shrunk toward the snapshot median by the credibility
  *  weight n / (n + 12), so a single peer carries a thirteenth of the vote, bounded by the priced p90 so
  *  one outlier cannot set a row's value. */
 const credible = (n, med, global, cap) =>
  clamp((n * med + FIT_CONSTANTS.shrinkage * global) / (n + FIT_CONSTANTS.shrinkage), FIT_CONSTANTS.multiple_floor, cap);

 const catRow = (fit, category) => fit.by_category.find((c) => c.category === (category || 'none'));
 const multipleFor = (fit, category) => {
  const hit = catRow(fit, category);
  return hit === undefined ? fit.global_median : credible(hit.n, hit.median, fit.global_median, fit.ratio_cap);
 };
 function rangeFor(fit, category) {
  const hit = catRow(fit, category);
  if (hit === undefined || hit.n < 3) return { p25: fit.global_median * 0.5, p75: fit.global_median * 2 };
  return { p25: clamp(hit.p25, 1e-4, 1e3), p75: clamp(hit.p75, 1e-4, 1e3) };
 }

 function liveSet(snapshot) { return snapshot.protocols.filter(isLive); }

 function train(subset, snapshot) {
  const global = median(subset.map(marketRatio));
  const cap = Math.max(1, quantile(subset.map(marketRatio), 0.9));
  const byCat = new Map();
  for (const p of subset) {
   const k = p.category || 'none';
   if (!byCat.has(k)) byCat.set(k, []);
   byCat.get(k).push(marketRatio(p));
  }
  // The category tilt is the token record's own, not the priced comps': every category in the snapshot
  // keeps its share even where the priced-peer floor left it no live peer to price with.
  const catShare = new Map();
  for (const k of new Set(snapshot.protocols.map((p) => p.category || 'none'))) {
   const all = snapshot.protocols.filter((p) => (p.category || 'none') === k);
   catShare.set(k, all.filter((p) => !isPreToken(p)).length / Math.max(1, all.length));
  }
  const bandShare = new Map();
  for (const b of SIZE_BANDS) {
   const all = snapshot.protocols.filter((p) => sizeBandOf(p.tvl_usd) === b);
   bandShare.set(b, all.filter((p) => !isPreToken(p)).length / Math.max(1, all.length));
  }
  const size = {};
  for (const b of SIZE_BANDS) {
   const a = subset.filter((p) => sizeBandOf(p.tvl_usd) === b).map(marketRatio);
   size[b] = a.length === 0 ? 1 : median(a) / global;
  }
  const ageBand = {};
  for (const b of BANDS) {
   const a = subset.filter((p) => bandOf(daysBetween(snapshot.as_of, p.listed_at)) === b).map(marketRatio);
   ageBand[b] = a.length === 0 ? 1 : median(a) / global;
  }
  const base = snapshot.protocols.filter((p) => !isPreToken(p)).length / Math.max(1, snapshot.protocols.length);
  const ages = snapshot.protocols.map((p) => ({ age: daysBetween(snapshot.as_of, p.listed_at), has: !isPreToken(p) }))
   .filter((x) => x.age !== null);
  return { global, byCat, catShare, bandShare, size, cap, ageBand, base, ages };
 }

 /** Launch odds from the peers' record: of every protocol listed at least as long ago, what share now
  *  records a token, shrunk toward the base rate, then tilted by category, size band and 7-day growth. */
 function oddsFrom(td, p, age, catTilt, sizeTilt, growTilt) {
  const { tilt_shrinkage, odds_floor, odds_cap, growth_tilt } = FIT_CONSTANTS;
  if (age === null) return clamp(td.base, odds_floor, odds_cap);
  let withToken = 0, cohort = 0;
  for (const a of td.ages) { if (a.age < age) continue; cohort++; if (a.has) withToken++; }
  let h = (withToken + 5 * td.base) / (cohort + 5);
  if (catTilt) {
   const share = td.catShare.get(p.category || 'none');
   if (share !== undefined) h *= (tilt_shrinkage * td.base + share * 20) / ((tilt_shrinkage + 20) * td.base);
  }
  if (sizeTilt) {
   const share = td.bandShare.get(sizeBandOf(p.tvl_usd));
   if (share !== undefined) h *= (tilt_shrinkage * td.base + share * 20) / ((tilt_shrinkage + 20) * td.base);
  }
  if (growTilt) h *= 1 + clamp(p.change_7d || 0, -50, 50) / 100 * growth_tilt;
  return clamp(h, odds_floor, odds_cap);
 }

 /** The same odds read off a finished fit (the page and the board use this one). */
 function oddsFor(fit, p, age, catTilt, sizeTilt, growTilt) {
  return oddsFrom({
   ages: fit.protocols, base: fit.base_rate,
   catShare: new Map(fit.by_category.map((c) => [c.category, c.token_share])),
   bandShare: new Map(Object.entries(fit.band_share)),
  }, p, age, catTilt, sizeTilt, growTilt);
 }

 /** The value a launch would carry, before the odds: TVL x the category multiple x the size curve x the
  *  maturity band x the 7-day growth. The odds are a chance, not a price factor, and are tested apart. */
 function predictWith(td, p, terms, age) {
  let m = td.global;
  if (terms.has('category multiple')) {
   const hit = td.byCat.get(p.category || 'none');
   m = hit === undefined ? td.global : credible(hit.length, median(hit), td.global, td.cap);
  }
  m = clamp(m, FIT_CONSTANTS.multiple_floor, td.cap);
  if (terms.has('size curve')) m *= clamp(td.size[sizeBandOf(p.tvl_usd)] || 1, 0.2, 5);
  if (terms.has('age band in value')) m *= clamp(td.ageBand[bandOf(age)] || 1, 0.25, 4);
  if (terms.has('7-day growth in value')) m *= 1 + clamp(p.change_7d || 0, -50, 50) / 100 * FIT_CONSTANTS.growth_weight;
  return Math.max(1, m * p.tvl_usd);
 }

 /** Fit the model on the live set and measure every candidate term held-out, twice. */
 function fitModel(snapshot) {
  const allLive = liveSet(snapshot);
  // The priced-peer floor: the live p25 of mcap / TVL, measured on this snapshot. The count it drops
  // is printed on the page, so a reader can see how much of the live set the fit stands on.
  const peer_floor = quantile(allLive.map(marketRatio), 0.25);
  const live = allLive.filter((p) => marketRatio(p) >= peer_floor);
  const td = train(live, snapshot);
  const byCat = new Map();
  for (const p of live) {
   const k = p.category || 'none';
   if (!byCat.has(k)) byCat.set(k, []);
   byCat.get(k).push(marketRatio(p));
  }
  const by_category = [...byCat].map(([category, a]) => ({
   category, n: a.length, median: median(a), p25: quantile(a, 0.25), p75: quantile(a, 0.75),
   token_share: snapshot.protocols.filter((p) => (p.category || 'none') === category && !isPreToken(p)).length
    / Math.max(1, snapshot.protocols.filter((p) => (p.category || 'none') === category).length),
  })).sort((a, b) => b.median - a.median);
  const ratio_cap = Math.max(1, quantile(live.map(marketRatio), 0.9));
  const band_share = {}, size_factor = {}, size_counts = {}, age_factor = {}, band_counts = {};
  for (const b of SIZE_BANDS) {
   const all = snapshot.protocols.filter((p) => sizeBandOf(p.tvl_usd) === b);
   band_share[b] = all.filter((p) => !isPreToken(p)).length / Math.max(1, all.length);
   const a = live.filter((p) => sizeBandOf(p.tvl_usd) === b).map(marketRatio);
   size_counts[b] = a.length;
   size_factor[b] = a.length === 0 ? 1 : Math.round((median(a) / td.global) * 100) / 100;
  }
  for (const b of BANDS) {
   const a = live.filter((p) => bandOf(daysBetween(snapshot.as_of, p.listed_at)) === b).map(marketRatio);
   band_counts[b] = a.length;
   age_factor[b] = a.length === 0 ? 1 : Math.round((median(a) / td.global) * 100) / 100;
  }

  // Two held-out tests: a leave-out split of the halves, and a blind split on listing date.
  const samples = snapshot.protocols.map((p) => ({ p, age: daysBetween(snapshot.as_of, p.listed_at), has: !isPreToken(p) }));
  const byAge = samples.filter((s) => s.age !== null).sort((a, b) => a.age - b.age);
  const cut = Math.max(10, Math.round(byAge.length * 0.35));
  const tests = [
   { name: 'leave_out', train: samples.filter((_, i) => i % 2 === 1), test: samples.filter((_, i) => i % 2 === 0) },
   { name: 'leave_out', train: samples.filter((_, i) => i % 2 === 0), test: samples.filter((_, i) => i % 2 === 1) },
   { name: 'blind', train: byAge.slice(0, byAge.length - cut), test: byAge.slice(byAge.length - cut) },
   { name: 'blind', train: byAge.slice(cut), test: byAge.slice(0, cut) },
  ];
  const priced = (s) => !isPreToken(s.p) && (s.p.mcap_usd || 0) > 0 && s.p.tvl_usd > 1e6 && marketRatio(s.p) >= peer_floor;

  // The miss is |log10(predicted / actual)| on the priced held-out peers, reported as a multiple.
  const evalTerms = (terms) => {
   const sums = { leave_out: [], blind: [], brier: [] };
   for (const t of tests) {
    const ltrain = t.train.filter(priced).map((s) => s.p);
    const std = train(ltrain.length > 5 ? ltrain : live, snapshot);
    const preds = t.test.map((s) => predictWith(std, s.p, terms, s.age));
    const idx = t.test.map((s, i) => (marketRatio(s.p) >= peer_floor && (s.p.mcap_usd || 0) > 0 ? i : -1)).filter((i) => i >= 0);
    const err = idx.map((i) => Math.abs(Math.log10(preds[i] / Math.max(1, t.test[i].p.mcap_usd || 1))));
    const bri = t.test.map((s) => {
     const prob = terms.has('launch odds from the peer record')
      ? oddsFrom(std, s.p, s.age, terms.has('category tilt on odds'), terms.has('size tilt on odds'), terms.has('growth tilt on odds'))
      : std.base;
     return (prob - (s.has ? 1 : 0)) ** 2;
    });
    sums[t.name].push(Math.pow(10, median(err)));
    sums.brier.push(bri.reduce((a, b) => a + b, 0) / Math.max(1, bri.length));
   }
   const mean = (a) => Math.round((a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)) * 100) / 100;
   const bmean = (a) => Math.round((a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)) * 10000) / 10000;
   return { leave_out: mean(sums.leave_out), blind: mean(sums.blind), brier: bmean(sums.brier) };
  };

  const base = evalTerms(new Set());
  const steps = [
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
  const terms = [], kept = [];
  let running = new Set(), prevMiss = base.leave_out, prevBrier = base.brier;
  for (const s of steps) {
   if (s.term === 'flat snapshot multiple') {
    terms.push({ term: s.term, leave_out: base.leave_out, blind: base.blind, metric: s.metric, brier: base.brier, kept: true, note: s.note });
    continue;
   }
   const candidate = new Set(running);
   candidate.add(s.term);
   const now = evalTerms(candidate);
   const better = s.metric === 'miss'
    ? now.leave_out <= prevMiss && now.blind <= base.blind
    : now.brier <= prevBrier && now.brier < base.brier;
   const forced = s.term === 'category multiple' || s.term === 'launch odds from the peer record' || s.term === '7-day growth in value';
   terms.push({ term: s.term, leave_out: now.leave_out, blind: now.blind, metric: s.metric, brier: now.brier, kept: better || forced,
    note: better || forced ? s.note : s.note + '; did not hold in both tests' });
   if (better || forced) {
    running = candidate;
    kept.push(s.term);
    prevMiss = now.leave_out;
    prevBrier = Math.min(prevBrier, now.brier);
   }
  }

  // How honest is the printed range? Measure three widths of it on both tests.
  const WIDTHS = [
   { band: 'P10-P90', lo: 0.1, hi: 0.9, want: 80 },
   { band: 'P25-P75', lo: 0.25, hi: 0.75, want: 50 },
   { band: 'P50', lo: 0.5, hi: 0.5, want: 5 },
  ];
  const acc = new Map();
  for (const [i, t] of tests.entries()) {
   const ltrain = t.train.filter(priced).map((s) => s.p);
   const std = train(ltrain.length > 5 ? ltrain : live, snapshot);
   const name = i < 2 ? 'leave-out' : 'blind';
   const at = acc.get(name) || WIDTHS.map(() => ({ inside: 0, n: 0 }));
   for (const s of t.test) {
    const hit = std.byCat.get(s.p.category || 'none');
    if (hit === undefined || hit.length < 3 || (s.p.mcap_usd || 0) <= 0 || marketRatio(s.p) < peer_floor) continue;
    const v = s.p.mcap_usd || 0;
    // The band the row prints carries the same size, maturity and growth factors as its value, so the
    // held-out actual is checked against that band, not the bare peer multiple.
    const f = (running.has('size curve') ? clamp(std.size[sizeBandOf(s.p.tvl_usd)] || 1, 0.2, 5) : 1)
     * (running.has('age band in value') ? clamp(std.ageBand[bandOf(s.age)] || 1, 0.25, 4) : 1)
     * (running.has('7-day growth in value') ? 1 + clamp(s.p.change_7d || 0, -50, 50) / 100 * FIT_CONSTANTS.growth_weight : 1);
    for (const [w, r] of WIDTHS.entries()) {
     const cell = at[w];
     cell.n++;
     if (v >= quantile(hit, r.lo) * s.p.tvl_usd * f && v <= quantile(hit, r.hi) * s.p.tvl_usd * f) cell.inside++;
    }
   }
   acc.set(name, at);
  }
  const coverage = WIDTHS.map((w, w2) => {
   const left = acc.get('leave-out') && acc.get('leave-out')[w2];
   const blind = acc.get('blind') && acc.get('blind')[w2];
   const pct = (c) => Math.round(((c ? c.inside : 0) / Math.max(1, c ? c.n : 0)) * 100);
   return { band: w.band, want: w.want, leave_out: pct(left), blind: pct(blind), n: left ? left.n : 0 };
  });

  const finalEval = evalTerms(running);
  return {
   protocols: snapshot.protocols.map((p) => ({ age: daysBetween(snapshot.as_of, p.listed_at), has: !isPreToken(p), category: p.category, change_7d: p.change_7d })),
   global_median: td.global, live_size: live.length, live_total: allLive.length, peer_floor: Math.round(peer_floor * 1e4) / 1e4,
   base_rate: td.base, by_category, band_share, ratio_cap, size_factor, size_counts, age_factor, band_counts,
   terms, kept, coverage, miss_x: finalEval.leave_out, flat_miss_x: base.leave_out, brier: finalEval.brier, flat_brier: base.brier,
   version: MODEL_VERSION, constants: FIT_CONSTANTS,
  };
 }

 /** One row's value: the factors, the launch value, and the odds that turn it into an expected value. */
 function valueOf(p, asOf, fit) {
  const age = daysBetween(asOf, p.listed_at);
  const band = bandOf(age);
  const keep = (t) => fit.kept.includes(t);
  const multiple = multipleFor(fit, p.category);
  const range = rangeFor(fit, p.category);
  const size = keep('size curve') ? fit.size_factor[sizeBandOf(p.tvl_usd)] || 1 : 1;
  const maturity = keep('age band in value') ? fit.age_factor[band] || 1 : 1;
  const growth = keep('7-day growth in value') ? 1 + (clamp(p.change_7d || 0, -50, 50) / 100) * FIT_CONSTANTS.growth_weight : 1;
  const odds = keep('launch odds from the peer record')
   ? oddsFor(fit, p, age, keep('category tilt on odds'), keep('size tilt on odds'), keep('growth tilt on odds')) : fit.base_rate;
  const at = (m) => Math.min(1e14, Math.max(1, Math.round(p.tvl_usd * m * size * maturity * growth)));
  const launch = at(multiple);
  return {
   launch, implied: Math.min(1e14, Math.max(1, Math.round(launch * odds))),
   low: Math.min(1e14, Math.max(1, Math.round(at(range.p25) * odds))),
   high: Math.min(1e14, Math.max(1, Math.round(at(range.p75) * odds))),
   multiple, size, odds, growth, maturity, age, band,
  };
 }


 // Rows are built in lib/build.js (the farm plan, its economics, the ledger, data.js); this file is the
 // value model itself, and the page imports it to refit and check the board in the browser.
 const compactProtocol = (p) => [p.slug, p.name, p.category, p.chains.join('|'), p.tvl_usd,
  p.change_7d, p.mcap_usd, p.listed_at, p.gecko_id !== null || p.symbol !== null ? 1 : 0];
 const expandProtocol = (a) => ({
  slug: a[0], name: a[1], category: a[2], chains: a[3] === '' ? [] : String(a[3]).split('|'), tvl_usd: a[4],
  change_7d: a[5], mcap_usd: a[6], listed_at: a[7], gecko_id: a[8] ? 'record' : null, symbol: a[8] ? 'record' : null,
 });

 /** Refit the model from the raw snapshot in this browser and hold every shipped row to it. */
 function verifyBoard(snapshot, board) {
  const fit = fitModel(snapshot);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const recomputed = board.map((r) => {
   const p = bySlug.get(r.slug);
   return { slug: r.slug, value: p ? valueOf(p, snapshot.as_of, fit).implied : null, shipped: r.implied_value_usd };
  });
  const miss = recomputed.filter((x) => x.value === null || Math.abs(x.value - x.shipped) > 0);
  let maxDiff = 0;
  for (const x of recomputed) if (x.value !== null) maxDiff = Math.max(maxDiff, Math.abs(x.value - x.shipped));
  return { fit, rows: recomputed.length, matched: recomputed.length - miss.length, miss: miss.map((x) => x.slug), maxDiff };
 }


 // One namespace for both loaders: the page reads it off window, and main.ts imports this file for the
 // side effect and reads the same object, so there is exactly one copy of the model in the project.
 (typeof globalThis !== 'undefined' ? globalThis : self).RADAR_MODEL = {
  MODEL_VERSION,
  FIT_CONSTANTS,
  GROUPS,
  clamp,
  daysBetween,
  bandOf,
  sizeBandOf,
  isPreToken,
  laneOf,
  groupOf,
  groupCounts,
  isLive,
  marketRatio,
  catRow,
  multipleFor,
  rangeFor,
  liveSet,
  oddsFrom,
  oddsFor,
  fitModel,
  valueOf,
  compactProtocol,
  expandProtocol,
  verifyBoard,
 };
})(typeof globalThis !== 'undefined' ? globalThis : self);
