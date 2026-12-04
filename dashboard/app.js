// Pre-Token Radar's page. Reads window.RADAR (written beside dashboard/ by main.ts) and renders the
// ranked board, its filters, a detail view per protocol and the model's own held-out record. No network:
// every byte shown is in data.js, and every number on a row comes from the row's own snapshot figures.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) return;
  var $ = function (id) { return document.getElementById(id); };
  var rowsEl = $('rows'), detail = $('detail'), table = $('table');
  var state = { q: '', lane: 'pre-token', category: 'all', sort: 'value', watched: false, open: null };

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

  // The integrity strip: the snapshot's shape and how much of it this board accounts for.
  (function strip() {
    var i = D.integrity, box = $('integrity');
    var chips = [
      [D.as_of, '<b>snapshot</b> as of'],
      [i.protocols, '<b></b>protocols in the snapshot'],
      [i.pre_token, '<b></b>record no token'],
      [i.on_watchlist_ranked + '/' + i.watchlist, '<b></b>watchlist ranked'],
      [i.live, '<b></b>live peers fitted'],
      [D.fit.miss_x + 'x', 'held-out <b></b>median miss'],
      [D.fit.within_x3 + '%', 'within 3x <b></b>']
    ];
    for (var k = 0; k < chips.length; k++) {
      var c = el('span', 'chip' + (k === 5 ? ' warn' : ''));
      if (k === 0) { c.textContent = chips[k][0] + ' '; c.appendChild(el('b', '', 'snapshot')); }
      else if (k === 1) { c.appendChild(el('b', '', String(chips[k][0]))); c.appendChild(document.createTextNode(' protocols in the snapshot')); }
      else if (k === 2) { c.appendChild(el('b', '', String(chips[k][0]))); c.appendChild(document.createTextNode(' record no token')); }
      else if (k === 3) { c.appendChild(el('b', '', String(chips[k][0]))); c.appendChild(document.createTextNode(' watchlist ranked')); }
      else if (k === 4) { c.appendChild(el('b', '', String(chips[k][0]))); c.appendChild(document.createTextNode(' live peers fitted')); }
      else if (k === 5) { c.appendChild(document.createTextNode('held-out ')); c.appendChild(el('b', '', String(chips[k][0]))); c.appendChild(document.createTextNode(' median miss')); }
      else { c.appendChild(document.createTextNode('within 3x ')); c.appendChild(el('b', '', String(chips[k][0]))); }
      box.appendChild(c);
    }
  })();

  // Category options, biggest first.
  (function categories() {
    var n = {};
    for (var k = 0; k < D.rows.length; k++) { var c = D.rows[k].category || 'none'; n[c] = (n[c] || 0) + 1; }
    var keys = Object.keys(n).sort(function (a, b) { return n[b] - n[a]; });
    var sel = $('category');
    for (var j = 0; j < keys.length; j++) {
      var o = el('option', '', keys[j] + ' (' + n[keys[j]] + ')');
      o.value = keys[j];
      sel.appendChild(o);
    }
  })();

  var source = state.lane === 'live' ? D.live : D.rows;

  function passes(r) {
    if (state.watched && !r.watchlisted) return false;
    if (state.category !== 'all' && (r.category || 'none') !== state.category) return false;
    if (state.lane !== 'all' && state.lane !== 'live' && r.lane !== state.lane) return false;
    if (state.q) {
      var hay = (r.name + ' ' + (r.category || '') + ' ' + r.chains.join(' ') + ' ' + r.slug).toLowerCase();
      if (hay.indexOf(state.q.toLowerCase()) < 0) return false;
    }
    return true;
  }
  function sorter(a, b) {
    if (state.sort === 'tvl') return b.tvl_usd - a.tvl_usd;
    if (state.sort === 'growth') return (b.change_7d === null ? -999 : b.change_7d) - (a.change_7d === null ? -999 : a.change_7d);
    if (state.sort === 'age') return (b.age_days === null ? -1 : b.age_days) - (a.age_days === null ? -1 : a.age_days);
    if (state.sort === 'multiple') return ((b.multiple || 0) - (a.multiple || 0));
    if (state.sort === 'rank') return a.rank - b.rank;
    return (b.implied_value_usd || 0) - (a.implied_value_usd || 0);
  }

  function render() {
    var list = (state.lane === 'live' ? D.live : D.rows).filter(passes).sort(sorter);
    rowsEl.textContent = '';
    $('count').textContent = list.length + ' of ' + (state.lane === 'live' ? D.live.length : D.rows.length) + ' rows in this lane';
    if (list.length === 0) {
      var tr = el('tr'), td = el('td', 'empty', 'No protocol matches. Clear the search or widen the lane.');
      td.colSpan = 8; tr.appendChild(td); rowsEl.appendChild(tr); return;
    }
    var frag = document.createDocumentFragment();
    for (var k = 0; k < list.length; k++) {
      var r = list[k], tr = el('tr');
      tr.tabIndex = 0;
      tr.setAttribute('data-slug', r.slug);
      if (state.lane === 'live') { tr.className = 'row-live'; }
      tr.appendChild(el('td', 'num rank', state.lane === 'live' ? '–' : String(r.rank)));
      var who = el('td'), box = el('div', 'who');
      box.appendChild(el('b', '', r.name));
      var meta = el('div', 'meta');
      if (r.category) meta.appendChild(el('span', 'tag', r.category));
      for (var q = 0; q < r.chains.length; q++) meta.appendChild(el('span', 'tag', r.chains[q]));
      if (r.watchlisted) meta.appendChild(el('span', 'tag watch', 'watchlist'));
      if (r.lane === 'wrapped-staked') meta.appendChild(el('span', 'tag wrap', 'wrapped/staked'));
      if (r.lane === 'versioned-pool') meta.appendChild(el('span', 'tag wrap', 'versioned pool'));
      box.appendChild(meta);
      who.appendChild(box);
      tr.appendChild(who);
      tr.appendChild(el('td', 'num', usd(r.tvl_usd)));
      var g = el('td', 'num ' + pctClass(r.change_7d), pct(r.change_7d));
      tr.appendChild(g);
      tr.appendChild(el('td', 'num', age(r.age_days)));
      tr.appendChild(el('td', 'num', state.lane === 'live' ? (r.multiple === null ? 'n/a' : r.multiple + 'x') : r.model.multiple + 'x'));
      tr.appendChild(el('td', 'num value', state.lane === 'live' ? usd(r.mcap_usd) : usd(r.implied_value_usd)));
      var v = r.verdict ? r.verdict.match(/over (\d+) minutes/) : null;
      tr.appendChild(el('td', 'num', v ? v[1] + ' min' : 'n/a'));
      frag.appendChild(tr);
    }
    rowsEl.appendChild(frag);
  }

  function open(slug, scroll) {
    var r = null;
    for (var k = 0; k < D.rows.length; k++) if (D.rows[k].slug === slug) r = D.rows[k];
    state.open = r;
    detail.textContent = '';
    if (location.hash !== '#p=' + slug) history.replaceState(null, '', '#p=' + slug);
    if (!r) { detail.hidden = true; return; }
    detail.hidden = false; document.body.classList.add("has-open");
    var head = el('h3');
    head.appendChild(document.createTextNode(r.name + ' '));
    if (r.category) head.appendChild(el('span', 'tag', r.category));
    for (var c = 0; c < r.chains.length; c++) head.appendChild(el('span', 'tag', r.chains[c]));
    var close = el('button', 'close', 'Close');
    close.type = 'button';
    close.onclick = function () { detail.hidden = true; document.body.classList.remove("has-open"); state.open = null; history.replaceState(null, '', ' '); };
    head.appendChild(close);
    detail.appendChild(head);
    detail.appendChild(el('p', 'note', 'Rank ' + r.rank + ' of ' + D.rows.length + ' pre-token protocols' + (r.watchlisted ? ', on the snapshot watchlist' : ', outside the watchlist and above nothing but its own figures') + '.'));

    var grid = el('div', 'dgrid');

    var m = el('div');
    m.appendChild(el('h4', '', 'The arithmetic'));
    var kv = el('dl', 'kv');
    var pairs = [
      ['TVL', usd(r.tvl_usd)],
      ['category market multiple', r.model.multiple + 'x (' + r.model.peer_n + ' live peers)'],
      ['7d growth factor', r.model.growth + 'x'],
      ['age band factor', r.model.maturity + 'x (' + r.band + ')'],
      ['implied value', usd(r.implied_value_usd)]
    ];
    for (var p = 0; p < pairs.length; p++) { kv.appendChild(el('dt', '', pairs[p][0])); kv.appendChild(el('dd', '', pairs[p][1])); }
    m.appendChild(kv);
    m.appendChild(el('p', 'note', 'The multiple is the shrunk median of market cap per dollar of TVL among live tokens in this category, so a thin category is pulled toward the snapshot-wide median. TVL times multiple times the growth and age factors is the implied value.'));
    grid.appendChild(m);

    var pl = el('div');
    pl.appendChild(el('h4', '', 'Farm it in six steps'));
    var ol = el('ol', 'steps');
    for (var s = 0; s < r.farm_steps.length; s++) ol.appendChild(el('li', '', r.farm_steps[s]));
    pl.appendChild(ol);
    pl.appendChild(el('p', 'verdict', r.verdict));
    grid.appendChild(pl);

    var pr = el('div');
    pr.appendChild(el('h4', '', 'Nearest priced peers in its category'));
    if (r.peers.length === 0) pr.appendChild(el('p', 'note', 'No live token in this category: the snapshot-wide median is used.'));
    else {
      var ul = el('ul', 'peers');
      for (var y = 0; y < r.peers.length; y++) {
        var li = el('li');
        li.appendChild(el('span', '', r.peers[y].name));
        li.appendChild(el('span', '', usd(r.peers[y].mcap_usd) + ' mcap / ' + usd(r.peers[y].tvl_usd) + ' TVL'));
        ul.appendChild(li);
      }
      pr.appendChild(ul);
      pr.appendChild(el('p', 'note', 'Peers show how the market prices TVL in this category; the multiple above is the shrunk median of all of them, not these three alone.'));
    }
    grid.appendChild(pr);
    detail.appendChild(grid);
    if (scroll) requestAnimationFrame(function () { window.scrollTo(0, detail.getBoundingClientRect().top + window.scrollY - 14); });
  }

  function rowAt(t) { while (t && t !== table && !t.getAttribute) t = t.parentNode; return t && t.getAttribute ? t.getAttribute('data-slug') : null; }
  rowsEl.addEventListener('click', function (e) { var s = rowAt(e.target); if (s) open(s, true); });
  rowsEl.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { var s = rowAt(e.target); if (s) { e.preventDefault(); open(s, true); } } });

  $('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
  $('lane').addEventListener('change', function (e) { state.lane = e.target.value; render(); });
  $('category').addEventListener('change', function (e) { state.category = e.target.value; render(); });
  $('sort').addEventListener('change', function (e) { state.sort = e.target.value; render(); });
  $('watched').addEventListener('change', function (e) { state.watched = e.target.checked; render(); });

  // The model card: stated in full, with the fit's own numbers.
  (function model() {
    $('modelhead').textContent = 'A protocol that records no token is worth, on this board, what the market already pays for one dollar of TVL in its own category, tempered by its seven-day growth and by how long it has run without a token. Every constant below was measured from the snapshot on the run that wrote it, on the ' + D.fit.live_size + ' protocols whose token already trades.';
    var steps = [
      'multiple = the shrunk median market cap per dollar of TVL of the live tokens in the protocol\'s category (shrunk ' + D.fit.constants.shrinkage + ' peers toward the snapshot median of ' + D.fit.global_median.toFixed(3) + 'x, kept inside ' + D.fit.constants.multiple_floor + 'x-' + D.fit.constants.multiple_cap + 'x)',
      'growth = 1 + clamp(change_7d, -50, 50) / 100 * ' + D.fit.constants.growth_weight,
      'maturity = the measured median multiple of the age band divided by the snapshot median (bands: ' + Object.keys(D.fit.age_factor).map(function (b) { return b + ' ' + D.fit.age_factor[b] + 'x on ' + D.fit.band_counts[b]; }).join(', ') + ')',
      'implied = round(tvl_usd * multiple * growth * maturity), capped at 100 trillion'
    ];
    for (var k = 0; k < steps.length; k++) { var li = el('li'); var code = el('code', '', steps[k]); li.appendChild(code); $('formula').appendChild(li); }
    $('fitnote').textContent = 'Each half of the live set was fitted and the other half scored, twice. The model missed by about ' + D.fit.miss_x + 'x the median (a flat snapshot-wide multiple missed by ' + (D.fit.held_out[0].flat_miss_x + D.fit.held_out[1].flat_miss_x) / 2 + 'x) and landed within 3x on ' + D.fit.within_x3 + '% of protocols: a category multiple is a weak predictor, and the board says so rather than claiming precision.';
    for (var h = 0; h < D.fit.held_out.length; h++) {
      var f = D.fit.held_out[h], tr = el('tr');
      tr.appendChild(el('td', '', 'fit ' + f.half + ' (n=' + f.n + ')'));
      tr.appendChild(el('td', '', f.miss_x + 'x'));
      tr.appendChild(el('td', '', f.flat_miss_x + 'x'));
      tr.appendChild(el('td', '', f.within_x3 + '%'));
      $('fitrows').appendChild(tr);
    }
  })();

  // Filters may arrive in the hash, so a view is linkable and a screenshot repeatable.
  (function fromHash() {
    var q = {}; location.hash.replace(/^#/, '').split('&').forEach(function (kv) { var x = kv.split('='); if (x[0] && x[1]) q[x[0]] = decodeURIComponent(x[1]); });
    if (q.q) { state.q = q.q; $('q').value = q.q; }
    if (q.lane) { state.lane = q.lane; $('lane').value = q.lane; }
    if (q.category) { state.category = q.category; $('category').value = q.category; }
    if (q.sort) { state.sort = q.sort; $('sort').value = q.sort; }
  })();
  render();
  $('board').setAttribute('aria-busy', 'false');
  table.hidden = false;
  var m = location.hash.match(/[#&]p=([^&]+)/);
  if (m) open(decodeURIComponent(m[1]), false);
})();
