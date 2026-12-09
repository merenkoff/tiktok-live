// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Keeps the Tauri npm packages and the Rust crates on one major.minor.
//
// `tauri build` refuses to build when `@tauri-apps/api` and the `tauri` crate
// (or a plugin's npm package and its crate) differ in major.minor — and the
// only workflow that runs `tauri build` is «POS Release». So a Dependabot PR
// that bumps one side (#554: `@tauri-apps/api` and `cli` 2.12 → 2.13, the
// crate left at 2.12) went green here and broke the release on every
// platform. This runs in pos-tests.yml, which every such PR triggers
// (`pos/**` covers `pos/src-tauri/` too), so the mismatch fails the PR.
//
// The CLI is held to the crate as well, though `tauri build` does not check
// it: the three move together, by hand, in one PR — see the Tauri ignores in
// .github/dependabot.yml.
//
// Versions are read from the two lock files — what `npm ci` and `cargo`
// actually install — never from the ranges in package.json / Cargo.toml.
//
//   node scripts/check-tauri-versions.mjs

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pos = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Installed npm versions of `@tauri-apps/*`, from package-lock.json. */
export function npmTauriVersions(lockText) {
  const lock = JSON.parse(lockText);
  const out = new Map();
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    const m = /^node_modules\/(@tauri-apps\/[^/]+)$/.exec(key);
    if (m && entry?.version) out.set(m[1], entry.version);
  }
  return out;
}

/** Versions of every crate in Cargo.lock (a name locked twice keeps both). */
export function cargoVersions(lockText) {
  const out = new Map();
  for (const block of lockText.split('[[package]]').slice(1)) {
    const name = /^name = "([^"]+)"$/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"$/m.exec(block)?.[1];
    if (!name || !version) continue;
    out.set(name, [...(out.get(name) ?? []), version]);
  }
  return out;
}

const majorMinor = (v) => v.split('.').slice(0, 2).join('.');

/**
 * The npm package ↔ crate pairs that must agree, and those that do not:
 * `@tauri-apps/api` and `@tauri-apps/cli` ↔ `tauri`,
 * `@tauri-apps/plugin-<x>` ↔ `tauri-plugin-<x>` where both are locked.
 */
export function tauriMismatches(npm, cargo) {
  const problems = [];
  const pairs = [];
  for (const [pkg, version] of npm) {
    if (pkg === '@tauri-apps/api' || pkg === '@tauri-apps/cli') {
      pairs.push([pkg, version, 'tauri']);
    } else {
      const plugin = /^@tauri-apps\/plugin-(.+)$/.exec(pkg)?.[1];
      if (plugin && cargo.has(`tauri-plugin-${plugin}`)) pairs.push([pkg, version, `tauri-plugin-${plugin}`]);
    }
  }
  for (const [pkg, version, crate] of pairs) {
    const crateVersions = cargo.get(crate);
    if (!crateVersions) {
      problems.push(`${pkg} ${version}: the crate «${crate}» is not in Cargo.lock`);
      continue;
    }
    if (!crateVersions.some((cv) => majorMinor(cv) === majorMinor(version))) {
      problems.push(`${pkg} ${version} ≠ crate ${crate} ${crateVersions.join(', ')}`);
    }
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const npm = npmTauriVersions(readFileSync(path.join(pos, 'package-lock.json'), 'utf8'));
  const cargo = cargoVersions(readFileSync(path.join(pos, 'src-tauri', 'Cargo.lock'), 'utf8'));
  if (!npm.has('@tauri-apps/api') || !cargo.has('tauri')) {
    console.error('check-tauri-versions: @tauri-apps/api or the tauri crate is missing from the lock files');
    process.exit(1);
  }
  const problems = tauriMismatches(npm, cargo);
  if (problems.length) {
    console.error('Tauri npm packages and Rust crates differ in major.minor — `tauri build` (POS Release) refuses that:');
    for (const p of problems) console.error(`  ${p}`);
    console.error(
      'Move them together in one PR: `cargo update tauri …` in pos/src-tauri AND the @tauri-apps packages in pos/, ' +
        'or keep the npm packages on the crate\'s line (`~2.12.x`).',
    );
    process.exit(1);
  }
  console.log(
    `check-tauri-versions: ok (tauri ${cargo.get('tauri').join(', ')}, @tauri-apps/api ${npm.get('@tauri-apps/api')})`,
  );
}
