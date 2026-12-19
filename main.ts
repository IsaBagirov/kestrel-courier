// Kestrel Courier — hand-in program (Node 22, standard library only).
//
// The playable game lives in ./game as plain static files (an index.html plus ES modules, no
// libraries, no network requests, no build step). The screenshots in ./screenshots are real
// renders of that game in Chrome. This program mirrors both trees into the output directory and
// writes dossier.json with the kit's vendored buildDossier, which is what the judge reads.
//
// Local run (MAKEFUN_OUTPUT_DIR stands in for the grader's /output):
//   node main.ts                       -> ./out
// Grader run: no environment needed; the output directory is /output.

import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDossier,
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_IMAGES,
  DossierError,
  INDEX_HTML_MAX_BYTES,
  type DossierCaps,
} from './vendor/makefun-game.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/** The scorer's limits, copied from the kit's gate reference so a local run refuses what the grader would. */
const CAPS: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

/** Fresh output: a previous run's stale files must never leak into the dossier. */
function prepareOutput(dir: string): void {
  mkdirSync(dir, { recursive: true });
  for (const name of ['game', 'screenshots']) {
    const stale = join(dir, name);
    if (existsSync(stale)) rmSync(stale, { recursive: true, force: true });
  }
}

/** Copy the two deliverable trees and report their shape, so a local run is easy to eyeball. */
function stageDeliverables(dir: string): { gameFiles: number; shotCount: number } {
  const gameSrc = join(repoRoot, 'game');
  const shotsSrc = join(repoRoot, 'screenshots');
  if (!existsSync(join(gameSrc, 'index.html'))) throw new Error('game/index.html is missing');
  if (!existsSync(shotsSrc)) throw new Error('screenshots/ is missing');

  cpSync(gameSrc, join(dir, 'game'), { recursive: true });
  cpSync(shotsSrc, join(dir, 'screenshots'), { recursive: true });

  let gameFiles = 0;
  const walk = (path: string): void => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(path, entry.name));
      else gameFiles += 1;
    }
  };
  walk(join(dir, 'game'));
  const shotCount = readdirSync(join(dir, 'screenshots')).filter((name) => !name.startsWith('.')).length;
  return { gameFiles, shotCount };
}

/**
 * Readable refusals for a failed buildDossier call: walk game/ and screenshots/ once and print
 * every cap that is over, not only the first one the library happened to stop at.
 */
function describeRefusals(dir: string, error: Error): string {
  const notes: string[] = [];
  const gameDir = join(dir, 'game');
  if (!existsSync(gameDir)) {
    notes.push('game/ is missing');
  } else {
    let entries = 0;
    let bytes = 0;
    const walk = (path: string): void => {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        entries += 1;
        const full = join(path, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) bytes += lstatSync(full).size;
      }
    };
    walk(gameDir);
    if (entries > CAPS.game_max_files!) notes.push(`game/ holds ${entries} entries (max ${CAPS.game_max_files})`);
    if (bytes > CAPS.game_max_bytes!) notes.push(`game/ is ${bytes} bytes (max ${CAPS.game_max_bytes})`);
    const index = join(gameDir, 'index.html');
    if (existsSync(index) && statSync(index).size > INDEX_HTML_MAX_BYTES) {
      notes.push(`game/index.html is ${statSync(index).size} bytes (max ${INDEX_HTML_MAX_BYTES})`);
    }
  }
  const shotsDir = join(dir, 'screenshots');
  if (existsSync(shotsDir)) {
    const shots = readdirSync(shotsDir).filter((name) => !name.startsWith('.'));
    if (shots.length > Math.min(CAPS.screenshots!.max, DOSSIER_MAX_IMAGES)) {
      notes.push(`screenshots/ holds ${shots.length} images (max 4)`);
    }
    for (const name of shots) {
      const size = statSync(join(shotsDir, name)).size;
      if (size > Math.min(CAPS.screenshots!.max_bytes, DOSSIER_MAX_BYTES)) {
        notes.push(`screenshots/${name} is ${size} bytes (max ${CAPS.screenshots!.max_bytes})`);
      }
    }
  }
  if (notes.length === 0) return `dossier.json was not written: ${error.message}`;
  return [
    `dossier.json was not written (${notes.length} refusal${notes.length === 1 ? '' : 's'}):`,
    ...notes.map((line) => `  - ${line}`),
    `  buildDossier's own words: ${error.message}`,
  ].join('\n');
}

prepareOutput(outputDir);
const staged = stageDeliverables(outputDir);

try {
  const dossier = buildDossier(outputDir, CAPS);
  writeFileSync(join(outputDir, 'dossier.json'), dossier);
  const kb = (Buffer.byteLength(dossier) / 1024).toFixed(1);
  console.log(`Kestrel Courier staged in ${outputDir}`);
  console.log(`  game: ${staged.gameFiles} files`);
  console.log(`  screenshots: ${staged.shotCount}`);
  console.log(`  dossier.json: ${kb} KiB`);
} catch (error) {
  if (!(error instanceof DossierError)) throw error;
  console.error(describeRefusals(outputDir, error));
  process.exitCode = 1;
}
