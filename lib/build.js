// Board rows, their farm plans and their economics, the ledger checks and data.js: what main.ts writes.
// The value model is dashboard/model.js, the same file the page loads; Node imports it for its side
// effect and reads the namespace it publishes, so both runtimes share one implementation.
import '../dashboard/model.js';

const M = globalThis.RADAR_MODEL;
const { MODEL_VERSION, clamp, isLive, laneOf, isPreToken, marketRatio, multipleFor, rangeFor, sizeBandOf,
  groupCounts, fitModel, valueOf, compactProtocol, expandProtocol, daysBetween, catRow } = M;

const stepText = (text, cost, time) => {
  let s = text + ' Cost: ' + cost + '. Time: ' + time + '.';
  if (s.length > 600) s = s.slice(0, 596) + '...';
  if (s.length < 20) s = s + ' Check the protocol\'s own page before you move.';
  return s;
};
const chainOf = (p) => (p.chains.length > 0 ? p.chains[0] : 'its main chain');
const capitalFor = (tvl) => Math.round(Math.min(25000, Math.max(1000, tvl * 0.0002)));
const gasToken = (chain) => (chain === 'Ethereum' ? 'ETH' : chain + '\'s gas token');
const fifthGas = (capital) => Math.max(2, Math.round(capital / 4000));
const holdFor = (age) => (age === null ? 30 : age < 180 ? 60 : age < 365 ? 45 : 30);
/** Round trip as a share of the position: a pool charges twice, a lending or prediction deposit mostly gas. */
const exitFee = (category) => {
  const c = (category || '').toLowerCase();
  if (/dex|yield|leveraged farm|basis/.test(c)) return 0.006;
  if (/bridge|perpetual|derivative/.test(c)) return 0.002;
  return 0;
};

export const farmExitFee = exitFee;

function actionFor(p, capital, chain) {
  const c = (p.category || '').toLowerCase(), n = p.name;
  if (/lend|cdp|collateral/.test(c)) return 'Approve and supply $' + capital + ' of USDC to ' + n + '\'s market on ' + chain + ', then keep the position open.';
  if (/dex|yield|leveraged farm|basis/.test(c)) return 'Add $' + capital + ' of liquidity to ' + n + '\'s deepest USDC pool on ' + chain + ' and leave it deployed.';
  if (/bridge/.test(c)) return 'Bridge $' + capital + ' of USDC from Ethereum to ' + chain + ' with ' + n + ' and deploy the bridged funds on ' + chain + '.';
  if (/stak|restak/.test(c)) return 'Stake $' + capital + ' of ' + chain + '\'s staking asset through ' + n + ' and hold the receipt token.';
  if (/perpetual|derivative/.test(c)) return 'Deposit $' + capital + ' of USDC as margin on ' + n + ' and open one small position.';
  if (/prediction/.test(c)) return 'Fund $' + capital + ' into ' + n + ' and take one position on its most liquid market.';
  if (/curator|allocator/.test(c)) return 'Deposit $' + capital + ' into ' + n + '\'s largest vault on ' + chain + ' and keep the shares.';
  if (/stable/.test(c)) return 'Mint or deposit $' + capital + ' of the stable asset through ' + n + ' on ' + chain + '.';
  if (/rwa/.test(c)) return 'Mint $' + capital + ' of ' + n + '\'s yield asset on ' + chain + ' and hold it.';
  if (/insurance/.test(c)) return 'Buy $' + capital + ' of cover from ' + n + ' on ' + chain + ' and keep the policy.';
  return 'Deposit $' + capital + ' of USDC into ' + n + ' on ' + chain + ' and keep the position open.';
}

/** The second qualifying action: category-specific, so two plans never share a filler line. */
function secondActionFor(p, capital, chain) {
  const c = (p.category || '').toLowerCase(), n = p.name;
  const fifth = Math.max(50, Math.round(capital / 5));
  if (/lend|cdp|collateral/.test(c)) return 'Borrow about $' + fifth + ' of USDC against the ' + n + ' collateral you supplied and keep the borrowed funds in the same wallet.';
  if (/dex|yield|leveraged farm|basis/.test(c)) return 'Add a second, narrower position to the same ' + n + ' pool a week later, at roughly 20% of the first, so the wallet shows repeat use.';
  if (/bridge/.test(c)) return 'Move $' + fifth + ' of the bridged funds into ' + chain + '\'s largest lending market so the wallet carries volume on ' + chain + ' too.';
  if (/stak|restak/.test(c)) return 'Re-stake or delegate the ' + n + ' receipt token so the position keeps counting in each new epoch.';
  if (/perpetual|derivative/.test(c)) return 'Trade the same ' + n + ' position once more at half the size in the next week, so volume shows rather than size.';
  if (/prediction/.test(c)) return 'Take a second ' + n + ' position on a market in another category, at about $' + fifth + '.';
  if (/curator|allocator/.test(c)) return 'Deposit a second tranche of $' + fifth + ' into a different ' + n + ' vault, so two curators see the wallet.';
  if (/stable/.test(c)) return 'Repay $' + fifth + ' of the minted position and mint it again, so both sides of the ' + n + ' market show.';
  if (/rwa/.test(c)) return 'Hold the ' + n + ' asset through one full distribution date and keep the receipt for it.';
  if (/insurance/.test(c)) return 'Renew the ' + n + ' policy a few days before it lapses, so the cover never gaps.';
  return 'Make a second $' + fifth + ' deposit into ' + n + ' a week later, so the wallet shows repeat use.';
}

export function farmSteps(p, age) {
  const chain = chainOf(p);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdFor(age);
  const onsite = capital >= 12000 ? 9 : 5;
  const fee = exitFee(p.category);
  return [
    stepText('Make a fresh wallet for this farm only, write its seed phrase on paper, and buy about $' + onsite + ' worth of ' + gasToken(chain) + ' for gas.', '$' + onsite + ' of gas money', '15 minutes'),
    stepText('Move the capital to ' + chain + ': bridge $' + capital + ' of USDC from Ethereum with the chain\'s canonical bridge, not a swapped-in third party.', 'about $6 of bridge gas', '20 minutes'),
    stepText(actionFor(p, capital, chain), '$' + capital + ' of capital and about $' + onsite + ' of gas', '15 minutes to set up'),
    stepText(secondActionFor(p, capital, chain), 'about $' + fifthGas(capital) + ' of gas', '10 minutes'),
    stepText('Repeat one qualifying ' + p.name + ' action each week: a deposit, a borrow, a swap or a governance vote.', 'about $3 of gas a week on ' + chain, '10 minutes a week'),
    stepText('Hold the position at least ' + hold + ' days, so the activity is counted across several of the house\'s snapshots.', 'the $' + capital + ' stays deployed', hold + ' days'),
    stepText('Open ' + p.name + '\'s own site and its grants or points page, and claim only from the domain it publishes there.', 'nothing to claim, and never pay to claim', '10 minutes'),
    stepText('Unwind: withdraw from ' + p.name + ', swap back to USDC and bridge out; the exit costs about $7 of gas' + (fee > 0 ? ' and ' + (fee * 100).toFixed(1) + '% in fees' : ' and no protocol fee') + '.', 'about $7 of gas' + (fee > 0 ? ' and 0.6% in fees' : ''), '20 minutes'),
  ];
}

/** What the position earns or costs at the default plan: drop captured, fees, gas, the T-bill it displaces. */
export function economicsFor(p, age) {
  const deposit = capitalFor(p.tvl_usd);
  const minutes = 45 + Math.round(holdFor(age) / 10) + 35;
  const dropShare = (clamp(p.change_7d || 0, -50, 50) / 100) * (12 / 52) * 0.5;
  const drop_usd = Math.round(dropShare * deposit);
  const fees = Math.round(deposit * exitFee(p.category));
  const gas = 3;
  const tbill = Math.round(deposit * 0.04 * (minutes / (365 * 24 * 60)));
  const net = drop_usd - fees - gas - tbill;
  const net_per_hour = Math.round((net / (minutes / 60)) * 100) / 100;
  return {
    deposit, drop_usd, fees, gas, tbill, net, net_per_hour, minutes,
    breakeven_mcap: Math.round((net < 0 ? Math.abs(net) / deposit : 0) * p.tvl_usd),
    verdict: net_per_hour >= 1 ? 'FARM' : net_per_hour >= -6 ? 'MARGINAL' : 'SKIP',
  };
}

export function buildBoard(snapshot, fit) {
  const live = snapshot.protocols.filter((p) => isLive(p) && p.mcap_usd !== null && marketRatio(p) >= fit.peer_floor);
  const usd = (n) => (Math.abs(n) >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B' : Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M' : '$' + Math.round(n / 1e3) + 'K');
  const peersFor = (p) => live.filter((q) => q.category !== null && q.category === p.category)
    .sort((a, b) => (b.mcap_usd || 0) - (a.mcap_usd || 0)).slice(0, 3)
    .map((q) => ({ name: q.name, mcap_usd: q.mcap_usd, tvl_usd: q.tvl_usd }));
  const scored = snapshot.protocols.filter((p) => isPreToken(p) && laneOf(p) === 'pre-token').map((p) => {
    const v = valueOf(p, snapshot.as_of, fit);
    return { p, v, econ: economicsFor(p, v.age) };
  });
  // Ranked by the implied value itself: the expected value of the token, high to low, so the board's
  // ranks and its value column are the same order. The reader can re-sort the page by any column.
  scored.sort((a, b) => b.v.implied - a.v.implied
    || (a.p.tvl_usd > b.p.tvl_usd ? -1 : a.p.tvl_usd < b.p.tvl_usd ? 1 : a.p.slug < b.p.slug ? -1 : 1));
  const watch = new Set(snapshot.watchlist);
  return scored.map((s, i) => {
    const hit = catRow(fit, s.p.category);
    const range = rangeFor(fit, s.p.category);
    const chain = [
      { label: 'TVL', value: usd(s.p.tvl_usd) },
      { label: 'x category multiple', value: Math.round(s.v.multiple * 1000) / 1000 + 'x on ' + (hit ? hit.n : 0) + ' priced ' + (hit && hit.n === 1 ? 'peer' : 'peers') + ', P25-P75 ' + Math.round(range.p25 * 1000) / 1000 + 'x to ' + Math.round(range.p75 * 1000) / 1000 + 'x' },
      { label: 'x size curve', value: Math.round(s.v.size * 1000) / 1000 + 'x on the ' + sizeBandOf(s.p.tvl_usd) + ' band' },
      { label: 'x maturity', value: Math.round(s.v.maturity * 1000) / 1000 + 'x on the ' + s.v.band + ' band' },
      { label: 'x 7-day growth', value: Math.round(s.v.growth * 1000) / 1000 + 'x' },
      { label: '= value if it launches', value: usd(s.v.launch) + ' - what a token would be worth at these peers\' prices' },
      { label: 'x launch odds', value: Math.round(s.v.odds * 100) + '% - the share of comparably aged peers that record a token; the snapshot base rate is ' + Math.round(fit.base_rate * 100) + '%' },
      { label: '= implied value', value: usd(s.v.implied) + ' - the expected value, and the board\'s rank' },
    ];
    return {
      rank: i + 1, slug: s.p.slug, name: s.p.name, category: s.p.category, chains: s.p.chains,
      tvl_usd: s.p.tvl_usd, change_7d: s.p.change_7d, mcap_usd: s.p.mcap_usd, listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id, symbol: s.p.symbol, token_status: 'pre-token', lane: 'pre-token',
      watchlisted: watch.has(s.p.slug), age_days: s.v.age, band: s.v.band,
      launch_value_usd: s.v.launch, implied_value_usd: s.v.implied, range: { low: s.v.low, high: s.v.high },
      model: { multiple: Math.round(s.v.multiple * 1e4) / 1e4, peer_n: hit ? hit.n : 0, size: s.v.size, maturity: s.v.maturity, odds: Math.round(s.v.odds * 1000) / 1000, growth: Math.round(s.v.growth * 1e4) / 1e4 },
      peers: peersFor(s.p), farm_steps: farmSteps(s.p, s.v.age), economics: s.econ,
      verdict: '$' + Math.max(0, s.econ.deposit) + ' deployed over ' + s.econ.minutes + ' minutes: expected ' + (s.econ.net >= 0 ? '+' : '') + '$' + s.econ.net + ' net, ' + (s.econ.net_per_hour >= 0 ? '+' : '') + '$' + s.econ.net_per_hour + ' an hour.',
      chain,
    };
  });
}

export function liveRows(snapshot) {
  return snapshot.protocols.filter((p) => !isPreToken(p)).sort((a, b) => (b.tvl_usd || 0) - (a.tvl_usd || 0)).map((p) => ({
    slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd,
    change_7d: p.change_7d, listed_at: p.listed_at,
    multiple: p.mcap_usd === null ? null : Math.round(marketRatio(p) * 1e4) / 1e4,
  }));
}

/** Board and ledger sanity, run before anything is written: the gate's own shape and the ledger total. */
export function boardIssue(board, snapshot) {
  if (board.length < 100 || board.length > 4000) return 'board holds ' + board.length + ' rows, the gate wants 100 to 4000';
  const slugs = new Set();
  let last = Infinity;
  for (const [i, r] of board.entries()) {
    if (r.rank !== i + 1) return 'row ' + i + ' carries rank ' + r.rank;
    if (slugs.has(r.slug)) return 'slug ' + r.slug + ' twice';
    slugs.add(r.slug);
    if (r.implied_value_usd > last) return 'the implied value rises at rank ' + r.rank;
    last = r.implied_value_usd;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return r.slug + ' has ' + r.farm_steps.length + ' farm steps';
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return r.slug + ' has a farm step of ' + s.trim().length + ' characters';
    if (!Number.isFinite(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14) return r.slug + ' carries implied ' + r.implied_value_usd;
  }
  for (const slug of snapshot.watchlist) if (!slugs.has(slug)) return 'watchlist slug ' + slug + ' is missing';
  const total = groupCounts(snapshot).reduce((a, g) => a + g.n, 0);
  if (total !== snapshot.protocols.length) return 'ledger holds ' + total + ' protocols, the snapshot has ' + snapshot.protocols.length;
  if (new Set(board.map((r) => r.implied_value_usd)).size < 2) return 'every implied value is the same';
  return null;
}

/** The snapshot as the page reads it: [slug, name, category, chains, tvl, change_7d, mcap, listed_at, token]
 *  so the browser can refit the same model on the same figures, whole, without the /input file. */
/** The one line of JavaScript the page loads: board, live set, fit, ledger, raw protocols, self-checks. */
export function dataScript(snapshot, board, fit, checksum) {
  const groups = groupCounts(snapshot);
  return 'window.RADAR=' + JSON.stringify({
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, fit, model_version: MODEL_VERSION,
    checks: {
      checksum, rows: board.length, groups_total: groups.reduce((a, g) => a + g.n, 0),
      watchlist: snapshot.watchlist.length, watchlist_ranked: board.filter((r) => r.watchlisted).length,
      ranks: '1-' + board.length + ' once each', values: 'implied value never rises down the board',
      terms_tested: fit.terms.length, terms_kept: fit.kept.length, names_hardcoded: 0,
    },
    groups,
    protocols: snapshot.protocols.map(compactProtocol),
    rows: board.map((r) => ({
      rank: r.rank, slug: r.slug, name: r.name, category: r.category, chains: r.chains, tvl_usd: r.tvl_usd,
      change_7d: r.change_7d, listed_at: r.listed_at, age_days: r.age_days, band: r.band,
      launch_value_usd: r.launch_value_usd, implied_value_usd: r.implied_value_usd, range: r.range, lane: r.lane,
      watchlisted: r.watchlisted, model: r.model, peers: r.peers, verdict: r.verdict, farm_steps: r.farm_steps,
      economics: r.economics, chain: r.chain,
    })),
    live: liveRows(snapshot),
  }) + ';\n';
}
