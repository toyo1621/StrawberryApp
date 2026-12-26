import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const platforms = ['ios', 'android'];
const MAX_BUNDLE_BYTES = 2.5 * 1024 * 1024;
const MAX_EXPORT_BYTES = 16 * 1024 * 1024;
const EXPECTED_ISLAND_ASSETS = 415;
const digest = async (file) => createHash('sha256').update(await readFile(file)).digest('hex');
const sourceHashes = (await Promise.all(Array.from({ length: EXPECTED_ISLAND_ASSETS }, (_, index) => (
  digest(path.resolve('src/assets/islands', `island-${String(index + 1).padStart(3, '0')}.svg`))
)))).sort();

for (const platform of platforms) {
  const exportDir = path.resolve(`.tmp/export-${platform}`);
  const metadata = JSON.parse(await readFile(path.join(exportDir, 'metadata.json'), 'utf8'));
  const platformMetadata = metadata.fileMetadata?.[platform];
  if (!platformMetadata?.bundle || !Array.isArray(platformMetadata.assets)) {
    throw new Error(`${platform} export metadata is incomplete.`);
  }

  const files = [platformMetadata.bundle, ...platformMetadata.assets.map(({ path: assetPath }) => assetPath)];
  const sizes = await Promise.all(files.map(async (file) => (await stat(path.join(exportDir, file))).size));
  const bundleBytes = sizes[0];
  const exportBytes = sizes.reduce((total, size) => total + size, 0);
  const islandAssets = platformMetadata.assets.filter(({ ext }) => ext === 'svg').length;
  const islandPaths = platformMetadata.assets.filter(({ ext }) => ext === 'svg').map(({ path: assetPath }) => assetPath);

  if (!platformMetadata.bundle.endsWith('.hbc')) {
    throw new Error(`${platform} production bundle is not Hermes bytecode.`);
  }
  if (bundleBytes > MAX_BUNDLE_BYTES) {
    throw new Error(`${platform} bundle is ${bundleBytes} bytes; budget is ${MAX_BUNDLE_BYTES}.`);
  }
  if (exportBytes > MAX_EXPORT_BYTES) {
    throw new Error(`${platform} export is ${exportBytes} bytes; budget is ${MAX_EXPORT_BYTES}.`);
  }
  if (islandAssets !== EXPECTED_ISLAND_ASSETS) {
    throw new Error(`${platform} export has ${islandAssets} island SVGs; expected ${EXPECTED_ISLAND_ASSETS}.`);
  }
  if (new Set(islandPaths).size !== EXPECTED_ISLAND_ASSETS) {
    throw new Error(`${platform} export has duplicate island SVG paths.`);
  }
  const islandHashes = (await Promise.all(islandPaths.map((assetPath) => digest(path.join(exportDir, assetPath))))).sort();
  if (islandHashes.some((hash, index) => hash !== sourceHashes[index])) {
    throw new Error(`${platform} island SVG contents do not match the source assets.`);
  }

  const sourceMap = JSON.parse(await readFile(path.join(exportDir, `${platformMetadata.bundle}.map`), 'utf8'));
  const sources = Array.isArray(sourceMap.sources)
    ? sourceMap.sources.filter((source) => typeof source === 'string').map((source) => source.replaceAll('\\', '/'))
    : [];
  if (!sources.some((source) => source.endsWith('/src/services/rankingFetch.native.ts'))
    || !sources.some((source) => source.endsWith('/node_modules/expo/src/winter/fetch/fetch.ts'))
    || sources.some((source) => source.endsWith('/src/services/rankingFetch.ts'))) {
    throw new Error(`${platform} bundle does not select the native Expo ranking transport.`);
  }

  console.log(
    `${platform} bundle budget passed: ${(bundleBytes / 1024 / 1024).toFixed(2)} MiB bytecode, `
    + `${(exportBytes / 1024 / 1024).toFixed(2)} MiB runtime files (source map excluded), ${islandAssets} island SVGs matched, native transport verified.`,
  );
}
