import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const checker = path.resolve('scripts/check-native-build.mjs');
const nativeSources = ['/src/services/rankingFetch.native.ts', '/node_modules/expo/src/winter/fetch/fetch.ts'];

test('native bundle checks reject wrong transport sources and missing, duplicated, or changed island assets', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'strawberry-native-build-'));
  const directories = Object.fromEntries(['ios', 'android'].map((platform) => [platform, path.join(root, '.tmp', `export-${platform}`)]));
  const maps = {};
  try {
    const source = path.join(root, 'src/assets/islands');
    mkdirSync(source, { recursive: true });
    for (let index = 0; index < 415; index += 1) {
      writeFileSync(path.join(source, `island-${String(index + 1).padStart(3, '0')}.svg`), `island-${index}`);
    }
    for (const [platform, directory] of Object.entries(directories)) {
      mkdirSync(path.join(directory, 'assets'), { recursive: true });
      writeFileSync(path.join(directory, 'main.hbc'), 'bytecode');
      const assets = Array.from({ length: 415 }, (_, index) => ({ path: `assets/${index}.svg`, ext: 'svg' }));
      for (const [index, asset] of assets.entries()) {
        copyFileSync(path.join(source, `island-${String(index + 1).padStart(3, '0')}.svg`), path.join(directory, asset.path));
      }
      writeFileSync(path.join(directory, 'metadata.json'), JSON.stringify({ fileMetadata: { [platform]: { bundle: 'main.hbc', assets } } }));
      maps[platform] = path.join(directory, 'main.hbc.map');
      writeFileSync(maps[platform], JSON.stringify({ sources: nativeSources }));
    }
    const check = () => execFileSync(process.execPath, [checker], { cwd: root, stdio: 'pipe' });
    assert.doesNotThrow(check);
    for (const sources of [[], [nativeSources[0]], [...nativeSources, '/src/services/rankingFetch.ts']]) {
      writeFileSync(maps.ios, JSON.stringify({ sources }));
      assert.throws(check, /native Expo ranking transport/);
    }
    writeFileSync(maps.ios, JSON.stringify({ sources: nativeSources }));
    rmSync(maps.android);
    assert.throws(check, /ENOENT/);
    writeFileSync(maps.android, JSON.stringify({ sources: nativeSources }));
    const firstAsset = path.join(directories.ios, 'assets/0.svg');
    const originalAsset = readFileSync(firstAsset);
    copyFileSync(path.join(directories.ios, 'assets/1.svg'), firstAsset);
    assert.throws(check, /island SVG contents do not match/);
    writeFileSync(firstAsset, originalAsset);
    rmSync(firstAsset);
    assert.throws(check, /ENOENT/);
    writeFileSync(firstAsset, originalAsset);
    const metadataPath = path.join(directories.ios, 'metadata.json');
    const metadata = JSON.parse(readFileSync(metadataPath, 'utf8'));
    metadata.fileMetadata.ios.assets[1].path = metadata.fileMetadata.ios.assets[0].path;
    writeFileSync(metadataPath, JSON.stringify(metadata));
    assert.throws(check, /duplicate island SVG paths/);
  } finally {rmSync(root, { recursive: true, force: true });}
});
