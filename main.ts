// token-radar-01 entry: reads the sealed snapshot, fits the peer-multiple model on the snapshot's own
// live-token protocols, ranks every pre-token protocol, writes board.json + data.js, copies dashboard/
// and screenshots/ to /output and writes dossier.json with the vendored makefun-board library.
//
// Outside the grader's container: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
// The model is dashboard/model.js, not a copy of it: the same file the page loads, imported here for
// the namespace it publishes, so one implementation prices the board and refits it in the browser.
import './dashboard/model.js';
import { buildBoard, boardIssue, dataScript } from './lib/build.js';

const { fitModel } = globalThis.RADAR_MODEL;
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;

// The snapshot's shape, as the model's header documents it. Types only: Node strips them at run time.
interface SnapshotProtocol {
  slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number;
  change_7d: number | null; mcap_usd: number | null; listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
interface Snapshot { as_of: string; source: string; floor_usd: number; protocols: SnapshotProtocol[]; watchlist: string[]; }
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory>\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

function parseSnapshot(raw: string): Snapshot {
  const d = JSON.parse(raw) as Partial<Snapshot>;
  if (typeof d.as_of !== 'string' || typeof d.floor_usd !== 'number' || !Array.isArray(d.protocols) || !Array.isArray(d.watchlist)) {
    throw new Error('snapshot is not one this model reads');
  }
  const protocols = d.protocols.filter((p): p is SnapshotProtocol => typeof p?.slug === 'string' && typeof p.tvl_usd === 'number' && Array.isArray(p.chains));
  return { as_of: d.as_of, source: String(d.source ?? ''), floor_usd: d.floor_usd, protocols, watchlist: d.watchlist.filter((s): s is string => typeof s === 'string') };
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const fit = fitModel(snapshot);
const board = buildBoard(snapshot, fit);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the board would fail the gate: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
const boardText = `${JSON.stringify({ rows: board })}\n`;
const checksum = createHash('sha256').update(boardText).digest('hex');
writeFileSync(join(out, 'board.json'), boardText);
writeFileSync(join(out, 'data.js'), dataScript(snapshot, board, fit, checksum));

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images: hand in the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) if (!IMAGE_NAME.test(name)) process.stderr.write(`token radar: bad screenshot name ${name}\n`);

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} watchlisted, ${board.length} pre-token rows ranked, ${fit.live_total} live protocols of which ${fit.live_size} priced peers fitted (floor mcap/tvl ${fit.peer_floor}, the live p25)\n` +
    `token radar: held-out miss x${fit.miss_x} on the priced population (flat x${fit.flat_miss_x}), brier ${fit.brier} (base ${fit.flat_brier}), kept ${fit.kept.join(', ')}; wrote board.json, data.js, dashboard/ (${readdirSync(join(out, 'dashboard')).length} files), screenshots/ (${shots.length}) and dossier.json\n`,
);
