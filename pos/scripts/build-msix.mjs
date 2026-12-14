#!/usr/bin/env node
// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
//
// Lays out the Microsoft Store package of the desktop cashier, ready for
// `makeappx pack /d <out>` (TechDocs/POS_DESKTOP.md «Microsoft Store (MSIX)»):
//
//   <out>/liveshop-pos.exe          the release binary (`tauri build --no-bundle`)
//   <out>/AppxManifest.xml          pos/msix/AppxManifest.xml, version filled in
//   <out>/Assets/*.png              the Store logos, from `tauri icon` output
//
//   node pos/scripts/build-msix.mjs --exe <liveshop-pos.exe> --icons <dir> --out <dir>
//
// Prints the package version (e.g. 2.11.1.0) on stdout, for the workflow.
// Runs on any OS; only makeappx needs Windows.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const POS = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TAURI_CONF = join(POS, 'src-tauri', 'tauri.conf.json');
const MANIFEST = join(POS, 'msix', 'AppxManifest.xml');

/** The logos AppxManifest.xml names, as `tauri icon` calls them. */
export const ASSETS = ['StoreLogo.png', 'Square44x44Logo.png', 'Square150x150Logo.png'];

/**
 * The app's semver as an MSIX version. The Store wants four numbers, each at
 * most 65535, and the fourth (revision) 0 — it keeps that one for itself.
 * A pre-release or build suffix has no place there, so it is refused rather
 * than dropped: two different builds must never share a package version.
 */
export function msixVersion(semver) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(semver).trim());
  if (!m) throw new Error(`Version «${semver}» is not plain MAJOR.MINOR.PATCH`);
  const parts = m.slice(1).map(Number);
  if (parts.some((n) => n > 65535)) throw new Error(`Version «${semver}» has a part above 65535`);
  return `${parts.join('.')}.0`;
}

/** The manifest template with the version filled in; refuses a template that lost its placeholder. */
export function renderManifest(template, version) {
  if (!template.includes('__VERSION__')) throw new Error('AppxManifest.xml has no __VERSION__');
  return template.replaceAll('__VERSION__', version);
}

/**
 * `--out` is emptied before the package is laid out, so it may only be a
 * folder that does not exist yet, an empty one, or an earlier layout (one
 * that holds AppxManifest.xml) — never whatever a mistyped path points at.
 */
export function assertDisposable(out) {
  if (!existsSync(out)) return;
  if (!statSync(out).isDirectory()) throw new Error(`--out «${out}» is not a folder`);
  const entries = readdirSync(out);
  if (entries.length > 0 && !entries.includes('AppxManifest.xml')) {
    throw new Error(`--out «${out}» is not empty and is not an earlier package layout — refusing to delete it`);
  }
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    if (!key?.startsWith('--') || argv[i + 1] === undefined) throw new Error(`Bad arguments near «${key}»`);
    out[key.slice(2)] = argv[i + 1];
  }
  for (const need of ['exe', 'icons', 'out']) {
    if (!out[need]) throw new Error(`--${need} is required`);
  }
  return out;
}

function main() {
  const { exe, icons, out } = args(process.argv.slice(2));
  const version = msixVersion(JSON.parse(readFileSync(TAURI_CONF, 'utf8')).version);

  for (const file of [exe, ...ASSETS.map((a) => join(icons, a))]) {
    if (!existsSync(file)) throw new Error(`Missing ${file}`);
  }

  assertDisposable(out);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'Assets'), { recursive: true });
  copyFileSync(exe, join(out, 'liveshop-pos.exe'));
  for (const asset of ASSETS) copyFileSync(join(icons, asset), join(out, 'Assets', asset));
  writeFileSync(join(out, 'AppxManifest.xml'), renderManifest(readFileSync(MANIFEST, 'utf8'), version));

  process.stdout.write(`${version}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    process.stderr.write(`build-msix: ${e.message}\n`);
    process.exit(1);
  }
}
