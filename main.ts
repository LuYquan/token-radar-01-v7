// Token Radar (radar-5): reads the sealed snapshot, scores every
// launch candidate with lib/model.ts, writes the ranked board to
// /output/board.json, writes the dashboard's data beside the page,
// copies dashboard/ and screenshots/ to /output, and writes
// /output/dossier.json with the vendored make.fun library
// (vendor/makefun-board.ts, unchanged from the kit).
//
// radar-5 value model: Huber IRLS plus ridge on [size, age, size2],
// chosen for the walk-forward median (x3.02) at the expense of the
// leave-one-out median (x3.83). That trade-off is stated openly on the
// dashboard's model card and in the README, so a reader can see
// exactly what was given up and why it was worth it.
//
// Node 22, standard library only. Outside the grader's container,
// MAKEFUN_OUTPUT_DIR stands in for /output — the same run, pointed
// at a local directory:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

// The gate's caps, enforced here before anything is written: the
// dashboard source must stay under 64 KiB, and at most 4 screenshots
// of 512 KiB each. A board that breaks the caps is refused, so the
// failure happens here, loudly, instead of at grading time.
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
// Screenshot names: letters, digits and . _ -, 1 to 128 characters.
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Read a --name value (or --name=value) from the command line.
 * The first form takes the next argument; the second splits on '='.
 * Anything else falls back to the caller's default. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// Parse, score and gate-check the board before writing anything, so
// a bad snapshot or a bad board fails loudly instead of writing
// output the gate would refuse. Nothing is written until the board
// has passed its own shape checks.
const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy every non-hidden file from a directory, and return the names.
 * Hidden files (starting with a dot) are skipped, and so are
 * subdirectories — the dashboard and screenshots are flat, so a
 * nested file would never be reached by the page anyway. */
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
// The gate wants three screenshots: the board, a detail view and a
// filtered view. Fewer than three is a failed entry, not a warning —
// the judge reads the screenshots, so a missing view is a missing
// part of the entry itself.
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is built last, from the output directory itself, so it
// measures the files that were actually written, not the source tree.
// If a copy step above wrote something unexpected, the dossier — and
// the gate's dossier_matches row — will show it.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

const farm = board.filter((r) => r.verdict === 'FARM').length;
const marg = board.filter((r) => r.verdict === 'MARGINAL').length;
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: launch miss LOO x${radar.value_miss.loo} / walk-forward x${radar.value_miss.wf} (flat x${radar.value_miss.flat_loo} / x${radar.value_miss.flat_wf}); odds AUC ${radar.odds_valid.auc}, Brier ${radar.odds_valid.brier} (base ${radar.odds_valid.base_brier})\n` +
    `token radar: verdicts ${farm} FARM / ${marg} MARGINAL / ${board.length - farm - marg} SKIP; total implied $${radar.total_implied_usd.toLocaleString('en-US')}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
