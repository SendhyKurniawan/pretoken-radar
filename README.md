[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/SendhyKurniawan/pretoken-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/SendhyKurniawan/pretoken-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Pre-Token Radar

A dashboard of the protocols in DefiLlama's sealed snapshot that record no token, ranked by what the
market already pays per dollar of TVL in each protocol's own category, with a farm plan and a costed
verdict on every row.

Entered in [make.fun's best token launch radar bounty](https://make.fun/bounty/token-radar-01).

## What it does

- `main.ts` reads `/input/snapshot.json`, fits the value model on the snapshot's own 128 live-token
  protocols, ranks all 342 pre-token protocols, writes `board.json` and `data.js`, copies `dashboard/`
  and `screenshots/` to `/output`, then writes `dossier.json` with `vendor/makefun-board.ts`.
- `lib/model.ts` holds the model: `implied = tvl_usd x shrunk category market multiple x growth factor x
  age-band factor`. Every constant is measured at run time from the snapshot; no name is special-cased.
- `dashboard/` is a static page with no framework and no network: a filterable, sortable board with a
  detail view per protocol, the arithmetic behind each number and the model's own held-out record.

## The model, in short

1. **Multiple**: the median market cap per dollar of TVL among live tokens in the protocol's category,
   shrunk toward the snapshot-wide median by the category's peer count, kept inside 0.02x-20x.
2. **Growth**: `1 + clamp(change_7d, -50, 50) / 100 x 0.3`.
3. **Maturity**: the measured median multiple of the protocol's age band (under 1y, 1-3y, 3y+, unknown)
   divided by the snapshot median.
4. **Implied value**: `round(tvl_usd x multiple x growth x maturity)`, capped at 100 trillion.

The model is fitted on one half of the live set and scored on the other, twice, and both misses are
written into `data.js` and shown on the page. On this snapshot it misses by about 4.7x the median and
lands within 3x on 36.7% of protocols, against 5.4x for a flat multiple: a category multiple is a weak
predictor and the board says so.

Protocols whose record carries a token are set aside as the market's own values. Wrapped, staked and
bridged copies and versioned pools are put in their own lanes, so the front of the board is protocols a
token could still be issued for.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Node 22.18 or later. Nothing is installed: standard library only.

## Files

| path | what it is |
| --- | --- |
| `main.ts` | the program: snapshot in, `/output` out |
| `lib/model.ts` | the fit, the value model, the farm plans, the board and its gate checks |
| `dashboard/index.html`, `app.css`, `app.js` | the page: board, filters, detail view, model card |
| `screenshots/` | board, detail view and filtered view captures |
| `vendor/makefun-board.ts` | make.fun's vendored `buildDossier`, unmodified |
| `LICENSE` | MIT |

`data.js` is written at run time beside `dashboard/` and is not in the repository; the page loads it
through `../data.js`.
