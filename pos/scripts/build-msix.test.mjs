// node --test pos/scripts/build-msix.test.mjs — run by .github/workflows/pos-msix.yml.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { ASSETS, assertDisposable, msixVersion, renderManifest } from './build-msix.mjs';

const POS = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = readFileSync(join(POS, 'msix', 'AppxManifest.xml'), 'utf8');
const tauri = JSON.parse(readFileSync(join(POS, 'src-tauri', 'tauri.conf.json'), 'utf8'));

test('a plain semver gets the revision 0 the Store keeps for itself', () => {
  assert.equal(msixVersion('2.11.1'), '2.11.1.0');
  assert.equal(msixVersion('10.0.65535'), '10.0.65535.0');
});

test('a pre-release, a build suffix or a part above 65535 is refused', () => {
  assert.throws(() => msixVersion('2.12.0-beta.1'));
  assert.throws(() => msixVersion('2.12.0+3'));
  assert.throws(() => msixVersion('2.12'));
  assert.throws(() => msixVersion('2.65536.0'));
});

test('the version in tauri.conf.json makes a valid package version', () => {
  assert.match(msixVersion(tauri.version), /^\d+\.\d+\.\d+\.0$/);
});

test('the manifest carries the identity Partner Center assigned', () => {
  assert.match(manifest, /Name="TechnologiesLLC\.LiveShopPOS"/);
  assert.match(manifest, /Publisher="CN=A24D5838-00BC-4B1C-B72C-E00B0FE3D9DC"/);
  assert.match(manifest, /<PublisherDisplayName>Technologies LLC<\/PublisherDisplayName>/);
  assert.match(manifest, /<DisplayName>LiveShop POS<\/DisplayName>/);
});

test('the manifest starts the binary the Tauri build makes', () => {
  assert.match(manifest, /Executable="liveshop-pos\.exe"/);
  assert.match(manifest, /EntryPoint="Windows\.FullTrustApplication"/);
});

test('every logo the manifest names is one the script copies', () => {
  const named = [...manifest.matchAll(/Assets\\([\w.]+\.png)/g)].map((m) => m[1]);
  assert.ok(named.length > 0);
  for (const file of named) assert.ok(ASSETS.includes(file), `${file} is not copied`);
});

test('rendering fills every placeholder and refuses a template without one', () => {
  const out = renderManifest(manifest, '2.11.1.0');
  assert.ok(!out.includes('__VERSION__'));
  assert.match(out, /Version="2\.11\.1\.0"/);
  assert.throws(() => renderManifest('<Package/>', '1.0.0.0'));
});

test('the Store listing is Ukrainian only: one declared language', () => {
  const languages = [...manifest.matchAll(/<Resource Language="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(languages, ['uk-UA']);
});

test('--out is emptied only when it is new, empty or an earlier layout', () => {
  const root = mkdtempSync(join(tmpdir(), 'msix-out-'));
  try {
    assert.doesNotThrow(() => assertDisposable(join(root, 'missing')));
    const empty = join(root, 'empty');
    mkdirSync(empty);
    assert.doesNotThrow(() => assertDisposable(empty));
    const layout = join(root, 'layout');
    mkdirSync(layout);
    writeFileSync(join(layout, 'AppxManifest.xml'), '<Package/>');
    assert.doesNotThrow(() => assertDisposable(layout));
    const foreign = join(root, 'foreign');
    mkdirSync(foreign);
    writeFileSync(join(foreign, 'notes.txt'), 'mine');
    assert.throws(() => assertDisposable(foreign), /refusing to delete/);
    assert.throws(() => assertDisposable(join(foreign, 'notes.txt')), /not a folder/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
