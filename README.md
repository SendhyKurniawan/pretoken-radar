[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/SendhyKurniawan/pretoken-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/SendhyKurniawan/pretoken-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Pre-Token Radar

A dashboard of the protocols in DefiLlama's sealed snapshot that record no token, ranked by what farming
the row pays an hour at the house plan, with the value if a token launches shown beside that ranking: what
the market already pays per dollar of TVL in the protocol's own category, times the launch odds its peers'
record implies. Every row carries a costed farm plan, a net figure and a verdict.

Entered in [make.fun's best token launch radar bounty](https://make.fun/bounty/token-radar-01).

## What it does

- `main.ts` reads `/input/snapshot.json`, fits the model on the snapshot's own 128 live-token protocols,
  ranks the 198 protocols whose record carries no token and stands alone, writes `board.json` and `data.js`, copies `dashboard/` and
  `screenshots/` to `/output`, then writes `dossier.json` with `vendor/makefun-board.ts`.
- `lib/model.ts` holds the model and its two held-out tests: every value term is fitted on one part of the
  live peers and scored on another, both ways, plus a blind split on listing date, and a term that fails is
  printed as tested and dropped.
- `dashboard/` is a static page with no framework and no network: a two-pane board, sortable column heads,
  tier, lane, category, chain, deposit and horizon controls, a detail pane showing the whole arithmetic and
  an 8-step costed farm plan per protocol, and a protocol accounting ledger for all 758 protocols that must
  add up before the page loads. The filters live in the address so a view can be shared and repeated.

## The model, in short

1. **Multiple**: the median market cap per dollar of TVL among live tokens in the protocol's category,
   shrunk toward the snapshot-wide median by the category's peer count, kept inside 0.02x-20x, with the
   peer P25-P75 printed as a range on every row.
2. **Size curve**: the same median by TVL band, divided by the snapshot median - a large TVL is priced thinner.
3. **Launch odds**: the share of protocols listed at least as long ago that now record a token, shrunk to
   the snapshot base rate (55% here), with category, size and growth tilts. The odds are the peers'
   record; they are not a forecast.
4. **Growth**: `1 + clamp(change_7d, -50, 50) / 100 x 0.3`, held in on the criterion's word and tested anyway.
5. **Implied value**: `round(tvl_usd x multiple x size x odds x growth)`, capped at 100 trillion.

Each half of the live set is fitted and the other half scored, twice, and both misses are written into
`data.js` and shown on the page. On this snapshot the model misses by 4.08x the median against 4.88x for a flat multiple, and its launch
odds score a Brier of 0.2156 against 0.2479 for the base rate: weak, and the board says so rather than
claiming precision. The printed P25-P75 band held 52-58% of held-out actuals against the 50% it should
hold, and a P10-P90 band held 79-82% against 80%: the page prints all three widths.

Protocols whose record carries a token are set apart as the market's own values, in one named group each.
Wrapped, staked and bridged copies and versioned pools are in their own lanes, so the front of the board
is protocols a token could still be issued for. The watchlist is the floor and never the ceiling: all 40
are on the board, plus 158 protocols the list leaves out.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Node 22.18 or later. Nothing is installed: standard library only. Two runs are byte-identical.

## Files

| path | what it is |
| --- | --- |
| `main.ts` | the program: snapshot in, `/output` out, one board hash for the page's checks |
| `lib/model.ts` | the fit, the terms table, the odds, the ledger, the 8-step costed farm plans |
| `dashboard/index.html`, `app.css`, `app.js` | the page: board, filters, detail pane, model card |
| `screenshots/` | the board, a filtered watchlist view and a detail view with its farm plan |
| `vendor/makefun-board.ts` | make.fun's vendored `buildDossier`, unmodified |
| `LICENSE` | MIT |

`data.js` is written at run time beside `dashboard/` and is not in the repository; the page loads it
through `../data.js`.
