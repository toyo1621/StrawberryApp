import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { getStartupScriptUrls, hasFaviconHeader, isReleaseMetadata } from './operational-contracts.mjs';

const buildDir = path.resolve('web-build');
const islandSourceDir = path.resolve('src/assets/islands');
const islandBuildDir = path.join(buildDir, 'assets/src/assets/islands');
const MAX_JS_BYTES = 660 * 1024;
const MAX_STARTUP_JS_BYTES = 520 * 1024;
const MAX_GZIP_JS_BYTES = 175 * 1024;
const MAX_TOTAL_BYTES = 14 * 1024 * 1024;
const MAX_ISLAND_ASSET_BYTES = 12 * 1024 * 1024;
const MAX_SINGLE_ISLAND_ASSET_BYTES = 80 * 1024;
const EXPECTED_ISLAND_ASSET_COUNT = 415;
const PRODUCTION_BASE_PATH = '/StrawberryApp/';

const walk = async (directory) => {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const entryPath = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(entryPath) : [entryPath];
  }));
  return nested.flat();
};

const files = await walk(buildDir);
const sizes = await Promise.all(files.map(async (file) => ({ file, size: (await stat(file)).size })));
const jsFiles = sizes.filter(({ file }) => file.endsWith('.js'));
const builtSvgFiles = sizes.filter(({ file }) => file.endsWith('.svg'));
const totalBytes = sizes.reduce((total, { size }) => total + size, 0);
const largestJs = jsFiles.reduce((largest, current) => current.size > largest.size ? current : largest, {
  file: '',
  size: 0,
});
const compressedJsFiles = await Promise.all(jsFiles.map(async ({ file }) => ({
  file,
  size: gzipSync(await readFile(file), { level: 9 }).byteLength,
})));
const largestCompressedJs = compressedJsFiles.reduce(
  (largest, current) => current.size > largest.size ? current : largest,
  { file: '', size: 0 },
);

if (jsFiles.length === 0) {
  throw new Error('No JavaScript bundle was found in web-build.');
}
if (largestJs.size > MAX_JS_BYTES) {
  throw new Error(`Largest JavaScript bundle is ${largestJs.size} bytes; budget is ${MAX_JS_BYTES}.`);
}
if (largestCompressedJs.size > MAX_GZIP_JS_BYTES) {
  throw new Error(
    `Largest gzip JavaScript bundle is ${largestCompressedJs.size} bytes; `
    + `budget is ${MAX_GZIP_JS_BYTES}.`,
  );
}
if (totalBytes > MAX_TOTAL_BYTES) {
  throw new Error(`Web build is ${totalBytes} bytes; budget is ${MAX_TOTAL_BYTES}.`);
}
if (builtSvgFiles.length !== EXPECTED_ISLAND_ASSET_COUNT) {
  throw new Error(`Web build has ${builtSvgFiles.length} SVGs; expected ${EXPECTED_ISLAND_ASSET_COUNT}.`);
}

const islandAssetNames = (await readdir(islandSourceDir))
  .filter((file) => /^island-\d{3}\.svg$/.test(file))
  .sort();
const expectedIslandAssetNames = Array.from(
  { length: EXPECTED_ISLAND_ASSET_COUNT },
  (_, index) => `island-${String(index + 1).padStart(3, '0')}.svg`,
);
if (islandAssetNames.join('\n') !== expectedIslandAssetNames.join('\n')) {
  throw new Error('The source island assets are incomplete or have unstable sequence names.');
}
const islandAssetSizes = await Promise.all(
  islandAssetNames.map(async (file) => ({ file, size: (await stat(path.join(islandSourceDir, file))).size })),
);
const builtIslands = new Map();
for (const { file } of builtSvgFiles) {
  const match = /^(island-\d{3})\.[0-9a-f]{32}\.svg$/.exec(path.basename(file));
  if (path.dirname(file) !== islandBuildDir || !match || builtIslands.has(`${match[1]}.svg`)) {
    throw new Error('The web build has an unexpected or duplicate island SVG.');
  }
  builtIslands.set(`${match[1]}.svg`, file);
}
await Promise.all(islandAssetNames.map(async (name) => {
  const built = builtIslands.get(name);
  if (!built || !(await readFile(built)).equals(await readFile(path.join(islandSourceDir, name)))) {
    throw new Error(`The web build is missing or has changed island SVG: ${name}.`);
  }
}));
const islandAssetBytes = islandAssetSizes.reduce((total, { size }) => total + size, 0);
const largestIslandAsset = islandAssetSizes.reduce(
  (largest, current) => current.size > largest.size ? current : largest,
  { file: '', size: 0 },
);
if (islandAssetBytes > MAX_ISLAND_ASSET_BYTES) {
  throw new Error(`Island SVGs use ${islandAssetBytes} bytes; budget is ${MAX_ISLAND_ASSET_BYTES}.`);
}
if (largestIslandAsset.size > MAX_SINGLE_ISLAND_ASSET_BYTES) {
  throw new Error(
    `${largestIslandAsset.file} uses ${largestIslandAsset.size} bytes; `
    + `single-island budget is ${MAX_SINGLE_ISLAND_ASSET_BYTES}.`,
  );
}

const textAssets = await Promise.all(
  files.filter((file) => /\.(?:html|js|css)$/.test(file)).map((file) => readFile(file, 'utf8')),
);
const indexHtml = await readFile(path.join(buildDir, 'index.html'), 'utf8');
const envExample = await readFile(path.resolve('.env.example'), 'utf8');
const releaseMetadata = JSON.parse(await readFile(path.join(buildDir, 'release.json'), 'utf8'));
const expectedApiUrl = envExample.match(/^EXPO_PUBLIC_RANKINGS_API_URL=(.+)$/m)?.[1]?.trim();
if (textAssets.some((text) => text.includes('cdn.jsdelivr.net/npm/flag-icons'))) {
  throw new Error('The web build still depends on the external flag icon CDN.');
}
if (!indexHtml.includes('<html lang="ja">') || !indexHtml.includes(PRODUCTION_BASE_PATH)) {
  throw new Error('The production language or GitHub Pages base path is missing.');
}
const startupScripts = getStartupScriptUrls(indexHtml, `https://build.invalid${PRODUCTION_BASE_PATH}`);
const nonemptyJsFiles = new Set(jsFiles.filter(({ size }) => size > 0).map(({ file }) => file));
if (startupScripts.length === 0 || startupScripts.some(({ pathname }) => (
  !nonemptyJsFiles.has(path.resolve(buildDir, pathname.slice(PRODUCTION_BASE_PATH.length)))
))) {
  throw new Error('The web build is missing a startup script referenced by index.html.');
}
const startupBytes = startupScripts.reduce((sum, { pathname }) => {
  const script = path.resolve(buildDir, pathname.slice(PRODUCTION_BASE_PATH.length));
  return sum + jsFiles.find(({ file }) => file === script).size;
}, 0);
if (startupBytes > MAX_STARTUP_JS_BYTES) {
  throw new Error(`Startup JavaScript is ${startupBytes} bytes; budget is ${MAX_STARTUP_JS_BYTES}.`);
}
const favicon = await readFile(path.join(buildDir, 'favicon.ico')).catch(() => null);
if (!favicon || !hasFaviconHeader(favicon)) {
  throw new Error('The web build favicon is missing or is not an ICO file.');
}
if (!expectedApiUrl || !textAssets.some((text) => text.includes(expectedApiUrl))) {
  throw new Error('The production rankings API URL is missing from the web build.');
}
if (!isReleaseMetadata(releaseMetadata, process.env.EXPO_PUBLIC_RELEASE_ID)) {
  throw new Error('The web release metadata is missing or does not match the requested release.');
}
if (
  !indexHtml.includes('http-equiv="Content-Security-Policy"')
  || !indexHtml.includes("script-src 'self'")
  || !indexHtml.includes(`connect-src 'self' ${new URL(expectedApiUrl).origin}`)
  || !indexHtml.includes('<meta name="referrer" content="no-referrer" />')
) {
  throw new Error('The production Content Security Policy or referrer policy is missing.');
}

console.log(
  `Web build budget passed: ${(startupBytes / 1024).toFixed(1)} KiB startup JS, `
  + `${(largestJs.size / 1024).toFixed(1)} KiB largest JS, `
  + `${(largestCompressedJs.size / 1024).toFixed(1)} KiB gzip, `
  + `${(islandAssetBytes / 1024 / 1024).toFixed(2)} MiB across ${islandAssetNames.length} island SVGs, `
  + `${(totalBytes / 1024 / 1024).toFixed(2)} MiB total.`,
);
