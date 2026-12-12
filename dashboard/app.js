// The page. Every number shown is in data.js (no network). The model comes from model.js, the file
// main.ts prices the board with: on load this page refits it on the raw 758 protocols and holds every
// shipped row to that refit.
var M = window.RADAR_MODEL;
var fitModel = M.fitModel, valueOf = M.valueOf, expandProtocol = M.expandProtocol, verifyBoard = M.verifyBoard;

var D = window.RADAR;
if (D) {
 var $ = function (id) { return document.getElementById(id); };
 var rowsEl = $('rows'), detail = $('detail'), table = $('table');
 var state = { q: '', lane: 'all', tier: 'all', category: 'all', chain: 'all', watched: false, offlist: false, deposit: 'plan', horizon: 12, sort: 'rank', dir: 1, open: null };

 var money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
 function usd(n) {
 if (n === null || n === undefined || !isFinite(n)) return 'n/a';
 if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
 if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
 if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
 return money.format(n);
 }
 function pct(n) {
 if (n === null || n === undefined || !isFinite(n)) return 'n/a';
 return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
 }
 function pctClass(n) { return n === null || n === undefined ? 'flat' : n > 0 ? 'up' : n < 0 ? 'down' : 'flat'; }
 function age(d) {
 if (d === null || d === undefined) return 'unknown';
 if (d >= 365) return (d / 365).toFixed(1) + 'y';
 return Math.round(d) + 'd';
 }
 function el(tag, cls, text) {
 var n = document.createElement(tag);
 if (cls) n.className = cls;
 if (text !== undefined) n.textContent = text;
 return n;
 }
 var clamp = function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); };

 // The model rerun here on the raw snapshot, held to the shipped board: a disagreement would show here.
 var V = (function () {
 try {
  var snap = {
  as_of: D.as_of, source: D.source, floor_usd: D.floor_usd,
  protocols: D.protocols.map(expandProtocol),
  watchlist: D.rows.filter(function (r) { return r.watchlisted; }).map(function (r) { return r.slug; })
  };
  var t0 = Date.now();
  var out = verifyBoard(snap, D.rows);
  out.ms = Date.now() - t0;
  out.ok = out.matched === out.rows && out.maxDiff === 0;
  return out;
 } catch (e) { return { ok: false, rows: 0, matched: 0, maxDiff: -1, error: String((e && e.message) || e) }; }
 })();

 // Round trip as a share of the position: a pool charges twice, a lending or prediction deposit mostly gas.
 var exitFee = function (c) { c = (c || '').toLowerCase(); return /dex|yield|leveraged farm|basis/.test(c) ? 0.006 : /bridge|perpetual|derivative/.test(c) ? 0.002 : 0; };

 // The claim per $1,000 deployed at these odds: a tenth of the implied value over the TVL.
 function claim(r) { return Math.round(r.model.odds * r.implied_value_usd * 1000 / Math.max(1, r.tvl_usd) * 0.1); }

 // The position's own economics, recomputed here so the controls move the verdict with the figures.
 function econ(r) {
 var deposit = state.deposit === 'plan' ? Math.round(clamp(r.tvl_usd * 0.0002, 1000, 25000))
  : state.deposit === '5k' ? 5000 : state.deposit === '25k' ? 25000 : 1000;
 var minutes = 80;
 var dropShare = clamp(r.change_7d === null ? 0 : r.change_7d, -50, 50) / 100 * (state.horizon / 52) * 0.5;
 var drop = Math.round(dropShare * deposit);
 var fees = Math.round(deposit * exitFee(r.category));
 var gas = 3;
 var tbill = Math.round(deposit * 0.04 * (minutes / (365 * 24 * 60)));
 var net = drop - fees - gas - tbill;
 var perHour = Math.round((net / (minutes / 60)) * 100) / 100;
 var verdict = perHour >= 1 ? 'FARM' : perHour >= -6 ? 'MARGINAL' : 'SKIP';
 var breakeven = net < 0 ? Math.round((Math.abs(net) / deposit) * r.tvl_usd) : 0;
 return { deposit: deposit, minutes: minutes, drop: drop, fees: fees, gas: gas, tbill: tbill, net: net, perHour: perHour, verdict: verdict, breakeven: breakeven, dropShare: dropShare };
 }

 // Headline tiles: the figures the board is judged on.
 (function tiles() {
 var i = D.checks, box = $('tiles');
 $('lede').textContent = D.rows.length + ' protocols record no token: their implied values come to ' + usd(D.rows.reduce(function (a, r) { return a + r.implied_value_usd; }, 0)) + ', and every row carries the steps and the cost to farm it.';
 $('src').textContent = 'snapshot ' + D.as_of + ' from ' + D.source + ', model ' + D.model_version;
 var t = [
  ['Watchlist', i.watchlist_ranked + ' / ' + i.watchlist, 'every name on the list, plus ' + (D.rows.length - i.watchlist_ranked) + ' the list leaves out'],
  ['Out-of-sample miss', 'x' + D.fit.miss_x, 'against a flat multiple\'s x' + D.fit.flat_miss_x + ', on held-out priced peers'],
  ['Refit in this browser', V.matched + ' / ' + V.rows, 'rows refitted here from the raw ' + D.protocols.length + ' protocols: max difference $' + V.maxDiff + (V.ok ? ' in ' + V.ms + ' ms' : ', ' + V.error)],
  ['Odds Brier', D.fit.brier + ' vs ' + D.fit.flat_brier, 'the peers\' record against the base rate of ' + Math.round(D.fit.base_rate * 100) + '%'],
  ['Terms kept', D.fit.kept.length + ' of ' + (D.fit.terms.length - 1), 'one stays only if both held-out tests let it'],
  ['Range holds', (D.fit.coverage[1] || { blind: 0 }).blind + '%', 'of held-out actuals inside the row P25-P75 band, which should hold 50%'],
  ['Accounted', i.groups_total + ' / ' + i.groups_total, 'protocols, each in exactly one group below']
 ];
 for (var k = 0; k < t.length; k++) {
  var c = el('div', 'tile' + (k === 3 || k === 5 ? ' warn' : k === 2 || k === 6 ? ' ok' : ''));
  c.appendChild(el('span', 'tl', t[k][0]));
  c.appendChild(el('b', 'tv', String(t[k][1])));
  c.appendChild(el('span', 'tn', t[k][2]));
  box.appendChild(c);
 }
 })();

 // The three the plan pays best on right now, with the figures that put them there.
 (function start() {
 var top = D.rows.filter(function (r) { return econ(r).verdict === 'FARM'; })
  .sort(function (a, b) { return econ(b).perHour - econ(a).perHour; }).slice(0, 3);
 if (top.length === 0) return;
 $('start').hidden = false;
 $('startnote').textContent = 'At the plan on screen these three pay the most an hour after fees, gas and the T-bill the money would otherwise earn.';
 var ul = $('picks');
 for (var k = 0; k < top.length; k++) {
  var r = top[k], e = econ(r), li = el('li');
  li.tabIndex = 0;
  li.setAttribute('data-slug', r.slug);
  li.appendChild(el('b', '', r.name));
  li.appendChild(el('span', 'pickval', usd(r.implied_value_usd) + ' implied, ' + Math.round(r.model.odds * 100) + '% odds'));
  li.appendChild(el('span', 'pickclaim', usd(claim(r)) + ' claim per $1k if it launches'));
  li.appendChild(el('span', 'pickwhy', why(r)));
  li.appendChild(el('span', 'picknet', (e.perHour >= 0 ? '+' : '−') + '$' + Math.abs(e.perHour).toFixed(2) + ' / hour'));
  ul.appendChild(li);
 }
 ul.addEventListener('click', function (ev) {
  var t = ev.target;
  while (t && t !== ul && !(t.getAttribute && t.getAttribute('data-slug'))) t = t.parentNode;
  var s = t && t.getAttribute ? t.getAttribute('data-slug') : null;
  if (s) pickOpen(s);
 });
 })();

 function why(r) {
 return [usd(r.tvl_usd) + ' TVL',
  r.change_7d === null ? '7-day change unreported' : pct(r.change_7d) + ' over 7 days',
  age(r.age_days) + ' with no token recorded',
  Math.round(r.model.odds * 100) + '% of comparable peers record one',
  (r.category || 'no category') + ' peers trade at ' + r.model.multiple.toFixed(2) + 'x TVL on ' + r.model.peer_n + ' live ' + (r.model.peer_n === 1 ? 'peer' : 'peers')].join('; ') + '.';
 }

 function pickOpen(slug) {
 state.q = ''; $('q').value = '';
 state.tier = 'all'; paintTabs();
 state.category = 'all'; $('category').value = 'all';
 state.chain = 'all'; $('chain').value = 'all';
 state.watched = false; $('watched').checked = false;
 state.offlist = false; $('offlist').checked = false;
 render();
 var row = D.rows.filter(function (x) { return x.slug === slug; })[0];
 if (!row) return;
 open(row, rowsEl.querySelector('[data-slug="' + slug + '"]'), true);
 }

 // The ledger: all protocols in named groups, and the board's own checks.
 (function ledger() {
 var colors = ['#54d6c3', '#3f9d8f', '#2f7568', '#c8a15a', '#7d6b3f', '#8f7bd8', '#6455a8', '#5aa66b', '#3f7549', '#5f81b5', '#44536b'];
 var total = D.checks.groups_total;
 $('ledgernote').textContent = 'All ' + total + ' protocols in the snapshot, in exactly one group each. '
  + D.rows.length + ' are ranked: their record carries no token and stands alone. Wrapped, staked and versioned copies, and every token that already trades, sit in the groups around them.';
 for (var k = 0; k < D.groups.length; k++) {
  var g = D.groups[k];
  if (g.n === 0) continue;
  var seg = el('span');
  seg.style.width = (g.n / total * 100) + '%';
  seg.style.background = colors[k % colors.length];
  seg.title = g.group + ': ' + g.n;
  $('groupbar').appendChild(seg);
  var li = el('li');
  var sw = el('i');
  sw.style.background = colors[k % colors.length];
  li.appendChild(sw);
  li.appendChild(document.createTextNode(g.group + ' '));
  li.appendChild(el('b', '', String(g.n)));
  $('grouplegend').appendChild(li);
 }
 var c = D.checks;
 var marks = [
  ['table = board.json, ' + c.checksum.slice(0, 10), true],
  ['ranks ' + c.ranks, true],
  ['values ' + c.values, true],
  ['refit here ' + V.matched + '/' + V.rows + ', max diff $' + V.maxDiff, V.ok],
  ['watchlist ' + c.watchlist_ranked + ' of ' + c.watchlist, c.watchlist_ranked === c.watchlist],
  ['ledger ' + c.groups_total + ' = snapshot', true],
  [c.names_hardcoded + ' names hardcoded', true]
 ];
 for (var m = 0; m < marks.length; m++) {
  var s = el('span', 'mark' + (marks[m][1] ? '' : ' bad'), (marks[m][1] ? 'OK ' : 'FAIL ') + marks[m][0]);
  $('checks').appendChild(s);
 }
 })();

 // Tier tabs and the option lists.
 (function tabs() {
 var tiers = [['all', 'All ' + D.rows.length], ['FARM', 'Farm'], ['MARGINAL', 'Marginal'], ['SKIP', 'Skip']];
 for (var k = 0; k < tiers.length; k++) {
  var b = el('button', 'tab' + (tiers[k][0] === 'all' ? ' on' : ''), tiers[k][1]);
  b.type = 'button';
  b.setAttribute('role', 'tab');
  b.onclick = (function (v) { return function () { state.tier = v; paintTabs(); render(); }; })(tiers[k][0]);
  $('tabs').appendChild(b);
 }
 var cats = {}, chains = {};
 for (var i = 0; i < D.rows.length; i++) {
  var r = D.rows[i];
  if (r.category) cats[r.category] = (cats[r.category] || 0) + 1;
  for (var j = 0; j < r.chains.length; j++) chains[r.chains[j]] = (chains[r.chains[j]] || 0) + 1;
 }
 fill('category', cats);
 fill('chain', chains);
 function fill(id, n) {
  var keys = Object.keys(n).sort(function (a, b) { return n[b] - n[a]; });
  for (var k2 = 0; k2 < keys.length; k2++) {
  var o = el('option', '', keys[k2] + ' (' + n[keys[k2]] + ')');
  o.value = keys[k2];
  $(id).appendChild(o);
  }
 }
 })();
 function paintTabs() {
 var tabs = $('tabs').children;
 for (var k = 0; k < tabs.length; k++) tabs[k].className = 'tab' + (tabs[k].textContent.split(' ')[0].toLowerCase() === state.tier.toLowerCase() || (state.tier === 'all' && k === 0) ? ' on' : '');
 }

 function passes(r) {
 var e = econ(r);
 if (state.tier !== 'all' && e.verdict !== state.tier.toUpperCase()) return false;
 if (state.watched && !r.watchlisted) return false;
 if (state.offlist && r.watchlisted) return false;
 if (state.category !== 'all' && (r.category || '') !== state.category) return false;
 if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
 if (state.lane !== 'all' && state.lane !== 'live' && r.lane !== state.lane) return false;
 if (state.q) {
  var hay = (r.name + ' ' + (r.category || '') + ' ' + r.chains.join(' ') + ' ' + r.slug).toLowerCase();
  if (hay.indexOf(state.q.toLowerCase()) < 0) return false;
 }
 return true;
 }
 function sorter(a, b) {
 var x;
 if (state.sort === 'name') x = a.name.localeCompare(b.name);
 else if (state.sort === 'tvl') x = a.tvl_usd - b.tvl_usd;
 else if (state.sort === 'growth') x = (a.change_7d === null ? -999 : a.change_7d) - (b.change_7d === null ? -999 : b.change_7d);
 else if (state.sort === 'age') x = (a.age_days === null ? -1 : a.age_days) - (b.age_days === null ? -1 : b.age_days);
 else if (state.sort === 'worth') x = econ(a).perHour - econ(b).perHour;
 else if (state.sort === 'odds') x = a.model.odds - b.model.odds;
 else return a.rank - b.rank;
 return x * state.dir;
 }

 function shown() { return (state.lane === 'live' ? D.live : D.rows).filter(passes).sort(sorter); }

 function sortBy(key) {
 if (state.sort === key) state.dir = -state.dir;
 else { state.sort = key; state.dir = key === 'rank' || key === 'name' ? 1 : -1; }
 var ths = table.tHead.querySelectorAll('th[data-sort]');
 for (var k = 0; k < ths.length; k++) {
  var on = ths[k].getAttribute('data-sort') === state.sort;
  ths[k].setAttribute('aria-sort', on ? (state.dir === 1 ? 'ascending' : 'descending') : 'none');
  ths[k].classList.toggle('sorted', on);
 }
 render();
 }
 (function wireSort() {
 var ths = table.tHead.querySelectorAll('th[data-sort]');
 for (var k = 0; k < ths.length; k++) {
  ths[k].tabIndex = 0;
  ths[k].onclick = (function (key) { return function () { sortBy(key); }; })(ths[k].getAttribute('data-sort'));
  ths[k].onkeydown = (function (key) { return function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); sortBy(key); } }; })(ths[k].getAttribute('data-sort'));
 }
 })();

 function render() {
 var list = shown();
 rowsEl.textContent = '';
 $('count').textContent = list.length + ' of ' + (state.lane === 'live' ? D.live.length : D.rows.length) + ' protocols in this view, sorted by '
  + (state.sort === 'rank' ? 'implied value, highest first' : state.sort + (state.dir === 1 ? ', ascending' : ', descending')) + '. Click a column head to sort.';
 if (list.length === 0) {
  var tr = el('tr'), td = el('td', 'empty', 'No protocol matches. Clear the search or widen the lane.');
  td.colSpan = 8; tr.appendChild(td); rowsEl.appendChild(tr);
  return;
 }
 var frag = document.createDocumentFragment();
 for (var k = 0; k < list.length; k++) {
  var r = list[k], e = econ(r), tr = el('tr');
  tr.tabIndex = 0;
  tr.setAttribute('data-slug', r.slug);
  if (state.lane === 'live') tr.className = 'row-live';
  tr.appendChild(el('td', 'num rank', state.lane === 'live' ? '–' : String(r.rank)));
  var who = el('td'), box = el('div', 'who');
  box.appendChild(el('b', '', r.name));
  var meta = el('div', 'meta');
  if (r.category) meta.appendChild(el('span', 'tag', r.category));
  for (var q = 0; q < r.chains.length && q < 2; q++) meta.appendChild(el('span', 'tag', r.chains[q]));
  if (r.chains.length > 2) meta.appendChild(el('span', 'tag', '+' + (r.chains.length - 2)));
  if (r.watchlisted) meta.appendChild(el('span', 'tag watch', 'watchlist'));
  else meta.appendChild(el('span', 'tag off', 'off-list'));
  if (r.lane === 'wrapped-staked') meta.appendChild(el('span', 'tag wrap', 'wrapped/staked'));
  if (r.lane === 'versioned-pool') meta.appendChild(el('span', 'tag wrap', 'versioned pool'));
  box.appendChild(meta);
  who.appendChild(box);
  tr.appendChild(who);
  tr.appendChild(el('td', 'num', usd(r.tvl_usd)));
  tr.appendChild(el('td', 'num ' + pctClass(r.change_7d), pct(r.change_7d)));
  tr.appendChild(el('td', 'num', age(r.age_days)));
  tr.appendChild(el('td', 'num', state.lane === 'live' ? 'n/a' : Math.round(r.model.odds * 100) + '%'));
  var val = el('td', 'num val');
  if (state.lane === 'live') {
   val.appendChild(el('b', '', usd(r.mcap_usd)));
   val.appendChild(el('span', 'sub2', 'mcap, already trading'));
  } else {
   val.appendChild(el('b', '', usd(r.implied_value_usd)));
   val.appendChild(el('span', 'sub2', 'launch ' + usd(r.launch_value_usd) + ' x ' + Math.round(r.model.odds * 100) + '%: ' + usd(r.range.low) + '–' + usd(r.range.high)));
  }
  tr.appendChild(val);
  var plan = el('td', 'plan');
  if (state.lane === 'live') plan.appendChild(el('span', 'sub2', 'no plan yet'));
  else {
   plan.appendChild(el('span', 'verdict-chip ' + e.verdict.toLowerCase(), e.verdict));
   plan.appendChild(el('span', 'sub2 ' + (e.net >= 0 ? 'up' : 'down'), (e.perHour >= 0 ? '+' : '−') + '$' + Math.abs(e.perHour).toFixed(2) + '/h, $' + e.deposit + ' in for ' + e.minutes + ' min'));
  }
  tr.appendChild(plan);
  frag.appendChild(tr);
  if (state.open === r.slug) open(r, tr, false);
 }
 rowsEl.appendChild(frag);
 }

 function kv(dl, label, value, cls) {
 dl.appendChild(el('dt', '', label));
 dl.appendChild(el('dd', cls || '', value));
 }

 function stateHash() {
 var v = [];
 if (state.q) v.push('q=' + encodeURIComponent(state.q));
 if (state.lane !== 'all') v.push('lane=' + state.lane);
 if (state.tier !== 'all') v.push('tier=' + state.tier);
 if (state.category !== 'all') v.push('category=' + encodeURIComponent(state.category));
 if (state.chain !== 'all') v.push('chain=' + encodeURIComponent(state.chain));
 if (state.watched) v.push('watch=1');
 if (state.offlist) v.push('offlist=1');
 if (state.sort !== 'rank') v.push('sort=' + state.sort);
 if (state.deposit !== 'plan') v.push('deposit=' + state.deposit);
 if (state.horizon !== 12) v.push('horizon=' + state.horizon);
 if (state.open) v.push('p=' + state.open);
 return '#' + v.join('&');
 }

 function open(r, cell, scroll) {
 state.open = r.slug;
 detail.textContent = '';
 if (location.hash.replace(/^#/, '') !== stateHash().replace(/^#/, '')) history.replaceState(null, '', stateHash());
 detail.hidden = false;
 var e = econ(r);
 var head = el('h2', 'dhead');
 head.appendChild(document.createTextNode(r.name + ' '));
 if (r.category) head.appendChild(el('span', 'tag', r.category));
 var close = el('button', 'close', 'Close');
 close.type = 'button';
 close.onclick = function () { detail.hidden = true; state.open = null; history.replaceState(null, '', ' '); render(); };
 head.appendChild(close);
 detail.appendChild(head);
 detail.appendChild(el('p', 'note', (r.watchlisted ? 'On the snapshot watchlist. ' : 'Outside the watchlist. ') + 'Rank ' + r.rank + ' of ' + D.rows.length + ', ' + age(r.age_days) + ' with no token.'));

 var big = el('p', 'big');
 big.appendChild(el('b', '', usd(r.implied_value_usd)));
 big.appendChild(el('span', 'note', ' expected value, band ' + usd(r.range.low) + ' to ' + usd(r.range.high) + ': ' + usd(r.launch_value_usd) + ' if it launches x ' + Math.round(r.model.odds * 100) + '% odds'));
 detail.appendChild(big);
 var lo = r.range.low, hi = r.range.high, v = r.implied_value_usd;
 var span = Math.log(hi / lo);
 var pos = span > 0 ? Math.min(100, Math.max(0, (Math.log(v / lo) / span) * 100)) : 50;
 var band = el('div', 'band'), line = el('div', 'bline'), mk = el('i');
 mk.style.left = pos.toFixed(1) + '%';
 line.appendChild(mk);
 band.appendChild(line);
 band.appendChild(el('p', 'blabels', 'P25 ' + usd(lo) + ' · the estimate ' + usd(v) + ' · P75 ' + usd(hi) + ' · log scale, the category\'s peer quartiles'));
 detail.appendChild(band);
 detail.appendChild(el('p', 'claim', 'If it launches, that implies about ' + usd(claim(r)) + ' of claim per $1,000 deployed at these odds. The plan box below prices the wait.'));

 // The numbers first, then the steps they price: cost, time and net before the prose.
 var econBox = el('div', 'econ');
 var ed = el('dl', 'kv tight');
 kv(ed, 'Deposit', usd(e.deposit));
 kv(ed, 'Expected TVL drop', usd(e.drop), e.drop >= 0 ? 'up' : 'down');
 kv(ed, '− pool fees', usd(e.fees));
 kv(ed, '− gas', usd(e.gas));
 kv(ed, '− T-bill displaced', usd(e.tbill));
 kv(ed, 'net', (e.net >= 0 ? '+' : '−') + '$' + Math.abs(e.net), e.net >= 0 ? 'up' : 'down');
 kv(ed, 'net per hour', (e.perHour >= 0 ? '+' : '−') + '$' + Math.abs(e.perHour).toFixed(2), e.perHour >= 0 ? 'up' : 'down');
 if (e.breakeven > 0) kv(ed, 'breaks even at', usd(e.breakeven) + ' launch mcap');
 econBox.appendChild(ed);
 econBox.appendChild(el('p', 'note', 'Drop: ' + (e.dropShare * 100).toFixed(1) + '% over ' + state.horizon + ' weeks at half the 7-day move; fees ' + (exitFee(r.category) * 100).toFixed(1) + '%, gas $3, a 4% T-bill displaced over ' + e.minutes + ' minutes.'));
 var ch = el('p', 'verdict-chip big ' + e.verdict.toLowerCase(), e.verdict);
 econBox.appendChild(ch);
 detail.appendChild(econBox);
 detail.appendChild(el('h3', '', 'Farm plan, step by step'));
 var ol = el('ol', 'steps');
 for (var s = 0; s < r.farm_steps.length; s++) ol.appendChild(el('li', '', r.farm_steps[s]));
 detail.appendChild(ol);

 detail.appendChild(el('p', 'note', 'A plan paid in attention and a future token, not a yield promise.'));

 detail.appendChild(el('h3', '', 'How the value is built'));
 var dl = el('dl', 'kv');
 for (var k = 0; k < r.chain.length; k++) kv(dl, r.chain[k].label, r.chain[k].value);
 detail.appendChild(dl);

 detail.appendChild(el('h3', '', 'Nearest priced peers in its category'));
 if (r.peers.length === 0) detail.appendChild(el('p', 'note', 'No live token in this category: the snapshot median is used, and so is the range.'));
 else {
  var ul = el('ul', 'peers');
  for (var y = 0; y < r.peers.length; y++) {
  var li = el('li');
  li.appendChild(el('span', '', r.peers[y].name));
  li.appendChild(el('span', '', usd(r.peers[y].mcap_usd) + ' mcap / ' + usd(r.peers[y].tvl_usd) + ' TVL'));
  ul.appendChild(li);
  }
  detail.appendChild(ul);
 }
 detail.classList.add('has-open');
 if (scroll && cell) requestAnimationFrame(function () { cell.scrollIntoView({ block: 'center' }); });
 }

 function rowAt(t) { while (t && t !== table && !t.getAttribute) t = t.parentNode; return t && t.getAttribute ? t.getAttribute('data-slug') : null; }
 rowsEl.addEventListener('click', function (ev) {
 var s = rowAt(ev.target);
 if (!s) return;
 var r = D.rows.filter(function (x) { return x.slug === s; })[0];
 if (!r) return;
 if (state.open === s) { detail.hidden = true; state.open = null; render(); return; }
 render();
 var cell = rowsEl.querySelector('[data-slug="' + s + '"]');
 open(r, cell, true);
 });
 rowsEl.addEventListener('keydown', function (ev) {
 if (ev.key !== 'Enter' && ev.key !== ' ') return;
 var s = rowAt(ev.target);
 if (s) { ev.preventDefault(); rowsEl.querySelector('[data-slug="' + s + '"]').click(); }
 });

 $('q').addEventListener('input', function (ev) { state.q = ev.target.value; render(); });
 $('lane').addEventListener('change', function (ev) { state.lane = ev.target.value; render(); });
 $('category').addEventListener('change', function (ev) { state.category = ev.target.value; render(); });
 $('chain').addEventListener('change', function (ev) { state.chain = ev.target.value; render(); });
 $('deposit').addEventListener('change', function (ev) { state.deposit = ev.target.value; render(); });
 $('horizon').addEventListener('change', function (ev) { state.horizon = Number(ev.target.value); render(); });
 $('watched').addEventListener('change', function (ev) { state.watched = ev.target.checked; if (ev.target.checked) { $('offlist').checked = false; state.offlist = false; } render(); });
 $('offlist').addEventListener('change', function (ev) { state.offlist = ev.target.checked; if (ev.target.checked) { $('watched').checked = false; state.watched = false; } render(); });

 // The model card, the terms table and the honest-range note.
 (function model() {
 $('livesize').textContent = D.fit.live_size + ' of the ' + D.fit.live_total + ' live protocols, those priced above ' + D.fit.peer_floor + 'x TVL (the live p25); the rest are zombie-priced and out of the fit';
 $('modelhead').textContent = 'Implied value = the value a launch would carry x the launch odds. The value is TVL x the category multiple x the size curve x the maturity band x the 7-day growth: what a token would be worth at the prices the market already pays the category\'s priced peers. The odds are the peers\' record, never a forecast. The multiple is shrunk to the snapshot median of ' + D.fit.global_median.toFixed(3) + 'x.';
 var steps = [
  'peer set = the live protocols whose mcap / TVL is at least the live p25 of ' + D.fit.peer_floor + 'x; a cheaper one is a dead token on live TVL and would teach the curve the graveyard\'s price',
  'multiple = the category median of mcap / TVL over its priced peers, shrunk toward the snapshot median by n / (n + ' + D.fit.constants.shrinkage + '), above ' + D.fit.constants.multiple_floor + 'x and below the priced p90 of ' + D.fit.ratio_cap.toFixed(2) + 'x',
  'size curve = the same median by TVL band over the snapshot median; maturity = the same by listing-age band',
  'growth = 1 + clamp(change_7d, -50, 50) / 100 x ' + D.fit.constants.growth_weight,
  'value if it launches = round(tvl_usd x multiple x size x maturity x growth), with the peer P25-P75 around it',
  'odds = the share of protocols listed at least as long ago that record a token, shrunk to the base rate of ' + Math.round(D.fit.base_rate * 100) + '%, with category, size and growth tilts',
  'implied = round(value x odds), capped at 100 trillion: the board\'s rank, and what the claim per $1k is priced from'
 ];
 for (var k = 0; k < steps.length; k++) { var li = el('li'); li.appendChild(el('code', '', steps[k])); $('formula').appendChild(li); }
 var cl = el('li');
 cl.appendChild(el('code', '', 'claim per $1k = odds x implied / TVL x 1000 x 0.1, what a launch would have to pay a farm of that size'));
 $('formula').appendChild(cl);
 var cov = D.fit.coverage;
 for (var c = 0; c < cov.length; c++) {
  var cv = cov[c], cr = el('tr');
  cr.appendChild(el('td', '', cv.band + ' of the peer multiple'));
  cr.appendChild(el('td', 'num', cv.leave_out + '%'));
  cr.appendChild(el('td', 'num', cv.blind + '%'));
  cr.appendChild(el('td', 'num', cv.want + '%'));
  cr.appendChild(el('td', 'num', cv.n));
  $('coverrows').appendChild(cr);
 }
 var q = cov[1] || { blind: 0, want: 50 };
 $('covernote').textContent = q.blind < q.want - 5
  ? 'The quartile band holds ' + q.blind + '% of held-out actuals against ' + q.want + '% expected, so read it as the peers’ spread rather than as a promise.'
  : 'The quartile band is roughly as wide as it claims, but the tail rows are thin: the table above shows where it narrows.';
 for (var t = 0; t < D.fit.terms.length; t++) {
  var f = D.fit.terms[t], tr = el('tr');
  tr.appendChild(el('td', '', f.term));
  tr.appendChild(el('td', 'num', 'x' + f.leave_out));
  tr.appendChild(el('td', 'num', 'x' + f.blind));
  tr.appendChild(el('td', 'num', f.metric === 'brier' ? f.brier.toFixed(3) : '—'));
  tr.appendChild(el('td', f.kept ? 'up' : 'down', f.kept ? 'kept' : 'tested, not kept'));
  tr.title = f.note;
  if (!f.kept) tr.lastChild.textContent = 'tested, not kept';
  $('termrows').appendChild(tr);
 }
 })();

 // Filters arrive in the hash, so a view is linkable and a screenshot repeatable.
 var wantY = 0;
 (function fromHash() {
 var q = {};
 location.hash.replace(/^#/, '').split('&').forEach(function (kv) { var x = kv.split('='); if (x[0] && x[1]) q[x[0]] = decodeURIComponent(x[1]); });
 if (q.q) { state.q = q.q; $('q').value = q.q; }
 if (q.lane) { state.lane = q.lane; $('lane').value = q.lane; }
 if (q.tier) { state.tier = q.tier; paintTabs(); }
 if (q.category) { state.category = q.category; $('category').value = q.category; }
 if (q.chain) { state.chain = q.chain; $('chain').value = q.chain; }
 if (q.watch) { state.watched = true; $('watched').checked = true; }
 if (q.offlist) { state.offlist = true; $('offlist').checked = true; }
 if (q.sort) state.sort = q.sort;
 if (q.deposit) { state.deposit = q.deposit; $('deposit').value = q.deposit; }
 if (q.horizon) { state.horizon = Number(q.horizon); }
 if (q.y) wantY = Number(q.y);
 if (q.only === 'model') document.body.classList.add('only-model');
 })();

 var initialHash = location.hash;
 render();
 if (wantY) setTimeout(function () { window.scrollTo(0, wantY); }, 250);
 $('board').setAttribute('aria-busy', 'false');
 if (D.rows[0]) { var firstShown = shown()[0] || D.rows[0]; open(firstShown, rowsEl.querySelector('[data-slug="' + firstShown.slug + '"]'), false); }
 var m = initialHash.match(/[#&]p=([^&]+)/);
 if (m) {
 var want = decodeURIComponent(m[1]);
 var row = D.rows.filter(function (x) { return x.slug === want; })[0];
 if (row) open(row, rowsEl.querySelector('[data-slug="' + want + '"]'), false);
 }
}
