import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { extractJavaScriptPaths } from './operational-contracts.mjs';

const root = process.cwd();
const fixture = mkdtempSync(path.join(tmpdir(), 'strawberry-web-gate-'));
const build = path.join(fixture, 'web-build');
const verify = (expectedError) => {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/check-web-build.mjs')], {
    cwd: fixture, encoding: 'utf8', env: process.env,
  });
  assert.equal(result.status, expectedError ? 1 : 0, result.stderr);
  if (expectedError) {assert.match(result.stderr, expectedError);}
};

try {
  cpSync(path.join(root, 'web-build'), build, { recursive: true });
  copyFileSync(path.join(root, '.env.example'), path.join(fixture, '.env.example'));
  symlinkSync(path.join(root, 'src'), path.join(fixture, 'src'), 'dir');
  const indexPath = path.join(build, 'index.html');
  const html = readFileSync(indexPath, 'utf8');
  const [script] = extractJavaScriptPaths(html);
  assert.ok(script);
  const url = new URL(script, 'https://build.invalid/StrawberryApp/');
  assert.ok(url.pathname.startsWith('/StrawberryApp/'));
  const scriptPath = url.pathname.slice('/StrawberryApp/'.length);
  const localScript = path.join(build, scriptPath);

  verify();
  const islandsDir = path.join(build, 'assets/src/assets/islands');
  const islands = readdirSync(islandsDir).filter((name) => name.endsWith('.svg')).sort();
  assert.equal(islands.length, 415);
  const firstIsland = path.join(islandsDir, islands[0]);
  const originalIsland = readFileSync(firstIsland);
  copyFileSync(path.join(islandsDir, islands[1]), firstIsland);
  verify(/missing or has changed island SVG/);
  writeFileSync(firstIsland, originalIsland);
  rmSync(firstIsland);
  copyFileSync(path.join(islandsDir, islands[1]), path.join(islandsDir, 'duplicate.svg'));
  verify(/unexpected or duplicate island SVG/);
  rmSync(path.join(islandsDir, 'duplicate.svg'));
  writeFileSync(firstIsland, originalIsland);
  copyFileSync(firstIsland, path.join(build, islands[0]));
  rmSync(firstIsland);
  verify(/unexpected or duplicate island SVG/);
  rmSync(path.join(build, islands[0]));
  writeFileSync(firstIsland, originalIsland);
  rmSync(localScript);
  verify(/missing a startup script/);
  copyFileSync(path.join(root, 'web-build', scriptPath), localScript);
  const extra = '/StrawberryApp/_expo/unexpected-startup.js';
  writeFileSync(path.join(build, '_expo/unexpected-startup.js'), ' '.repeat(100 * 1024));
  writeFileSync(indexPath, html.replace('</body>', `<script src="${extra}" defer></script></body>`));
  verify(/Startup JavaScript/);
  writeFileSync(indexPath, html.replace(script, '/outside/start.js'));
  verify(/outside the application path/);
  writeFileSync(indexPath, html);
  writeFileSync(path.join(build, 'favicon.ico'), html);
  verify(/favicon is missing or is not an ICO/);
  console.log('Web build gate rejects missing, modified, duplicated, or misplaced assets.');
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
