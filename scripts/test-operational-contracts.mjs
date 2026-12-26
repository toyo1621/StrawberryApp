import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RANKINGS_API_VERSION } from './generated/rankingContract.mjs';
import { readD1MigrationPlan, verifyD1After, verifyD1Before } from './d1-release-guard.mjs';
import {
  extractJavaScriptPaths,
  getStartupScriptUrls,
  hasFaviconHeader,
  hasHealthyJavaScriptBundles,
  isCompatibleProductionRelease,
  isReleaseMetadata,
  isSyntheticCleanupComplete,
  matchesRankingsRelease,
} from './operational-contracts.mjs';

const ignoreFixture = await mkdtemp(join(tmpdir(), 'strawberry-ignore-'));
try {
  await writeFile(join(ignoreFixture, '.gitignore'), await readFile(new URL('../.gitignore', import.meta.url)));
  const git = (...args) => spawnSync('git', ['-c', 'core.excludesFile=/dev/null', ...args], { cwd: ignoreFixture, encoding: 'utf8' });
  assert.equal(git('init', '-q', '--template=').status, 0);
  for (const name of ['.env', '.env.local', '.env.production', '.env.development.local', 'worker/.env.test', '.dev.vars', 'worker/.dev.vars.production']) {
    assert.equal(git('check-ignore', '--no-index', '-q', '--', name).status, 0, `${name} must be ignored`);
  }
  for (const name of ['.env.example', 'worker/.env.example', '.dev.vars.example']) {
    assert.equal(git('check-ignore', '--no-index', '-q', '--', name).status, 1, `${name} must remain shareable`);
  }
} finally {await rm(ignoreFixture, { recursive: true, force: true });}

const release = {
  ok: true,
  headerVersion: String(RANKINGS_API_VERSION),
  headerReleaseId: 'commit-a',
  body: { ok: true, version: RANKINGS_API_VERSION, release: 'commit-a' },
  expectedVersion: String(RANKINGS_API_VERSION),
  expectedReleaseId: 'commit-a',
};

assert.equal(matchesRankingsRelease(release), true);
assert.equal(matchesRankingsRelease({ ...release, expectedReleaseId: 'commit-b' }), false);
assert.equal(matchesRankingsRelease({ ...release, headerReleaseId: 'commit-b' }), false);
assert.equal(matchesRankingsRelease({ ...release, headerVersion: '3' }), false);
assert.equal(matchesRankingsRelease({ ...release, expectedReleaseId: undefined }), true);

const cleanup = {
  syntheticScoreCreated: true,
  deleted: 1,
  history: [],
  submissionId: 'synthetic-score',
};

assert.equal(isSyntheticCleanupComplete(cleanup), true);
assert.equal(isSyntheticCleanupComplete({ ...cleanup, deleted: 0 }), false);
assert.equal(isSyntheticCleanupComplete({
  ...cleanup,
  history: [{ id: cleanup.submissionId }],
}), false);
assert.equal(isSyntheticCleanupComplete({ ...cleanup, history: null }), false);
assert.equal(isSyntheticCleanupComplete({ ...cleanup, syntheticScoreCreated: false, deleted: 0 }), true);

const releaseMetadata = { release: 'a'.repeat(40), apiVersion: RANKINGS_API_VERSION };
assert.equal(isReleaseMetadata(releaseMetadata), true);
assert.equal(isReleaseMetadata(releaseMetadata, 'a'.repeat(40)), true);
assert.equal(isReleaseMetadata(releaseMetadata, 'b'.repeat(40)), false);
assert.equal(isReleaseMetadata({ release: 'development', apiVersion: RANKINGS_API_VERSION }), true);
assert.equal(isReleaseMetadata({ release: 'short', apiVersion: RANKINGS_API_VERSION }), false);
assert.equal(isCompatibleProductionRelease({
  webRelease: releaseMetadata,
  apiHealth: { ok: true, version: RANKINGS_API_VERSION, release: 'a'.repeat(40) },
  apiHeaderRelease: 'a'.repeat(40),
}), true);
assert.equal(isCompatibleProductionRelease({
  webRelease: releaseMetadata,
  apiHealth: { ok: true, version: RANKINGS_API_VERSION, release: 'b'.repeat(40) },
  apiHeaderRelease: 'b'.repeat(40),
}), false);
assert.equal(isCompatibleProductionRelease({
  webRelease: { release: 'development', apiVersion: RANKINGS_API_VERSION },
  apiHealth: { ok: true, version: RANKINGS_API_VERSION, release: 'development' },
  apiHeaderRelease: 'development',
}), false);

const splitBundleHtml = `
  <script src="/runtime.js" defer></script>
  <script src="/common.js" defer></script>
  <script src="/main.js" defer></script>
  <script src="/main.js" defer></script>
`;
assert.deepEqual(extractJavaScriptPaths(splitBundleHtml), [
  '/runtime.js',
  '/common.js',
  '/main.js',
]);
assert.deepEqual(extractJavaScriptPaths(null), []);
const appUrl = 'https://web.test/StrawberryApp/';
assert.deepEqual(getStartupScriptUrls('<script src="scripts/main.js?v=1"></script>', appUrl).map(({ href }) => href), [
  `${appUrl}scripts/main.js?v=1`,
]);
for (const source of ['../main.js', '/StrawberryApp-other/main.js', 'https://elsewhere.test/StrawberryApp/main.js']) {
  assert.throws(() => getStartupScriptUrls(`<script src="${source}"></script>`, appUrl), /outside the application path/);
}

const icon = new Uint8Array(100);
icon.set([0, 0, 1, 0, 1, 0]);
assert.equal(hasFaviconHeader(icon), true);
assert.equal(hasFaviconHeader(new TextEncoder().encode(`<html>${' '.repeat(100)}</html>`)), false);
icon[4] = 8;
assert.equal(hasFaviconHeader(icon), false);

const splitBundles = [
  { ok: true, contentType: 'text/javascript; charset=utf-8', byteLength: 3_800 },
  { ok: true, contentType: 'application/javascript', byteLength: 54_000 },
  { ok: true, contentType: 'text/javascript', byteLength: 630_000 },
];
assert.equal(hasHealthyJavaScriptBundles(splitBundles), true);
assert.equal(hasHealthyJavaScriptBundles([
  ...splitBundles.slice(0, 2),
  { ...splitBundles[2], ok: false },
]), false);
assert.equal(hasHealthyJavaScriptBundles([
  { ok: true, contentType: 'text/javascript', byteLength: 99_999 },
]), false);

const { load } = createRequire(import.meta.url)('js-yaml');
const readWorkflow = async (name) => load(await readFile(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8'));
const { jobs: pages } = await readWorkflow('deploy-pages');
const { jobs: worker, on: workerTriggers } = await readWorkflow('deploy-worker');
assert.equal(pages.build.if, "github.ref == 'refs/heads/main'");
assert.equal(worker.deploy.if, "github.ref == 'refs/heads/main'");
assert.deepEqual(Object.keys(workerTriggers), ['workflow_call']);
const workerSteps = worker.deploy.steps.map((step) => step.name ?? step.uses);
const moderationGate = workerSteps.indexOf('Require moderation administration before turning on reports');
assert.ok(moderationGate >= 0 && moderationGate < workerSteps.indexOf('Apply D1 migrations'));
const capture = worker.deploy.steps.find((step) => step.id === 'd1-before');
const migrate = workerSteps.indexOf('Apply D1 migrations');
const verify = worker.deploy.steps[migrate + 1];
assert.ok(worker.deploy.steps.indexOf(capture) > moderationGate && worker.deploy.steps.indexOf(capture) < migrate);
assert.match(capture.run, /d1-release-guard\.mjs capture --remote/);
assert.equal(verify.run, 'node scripts/d1-release-guard.mjs verify --remote');
assert.equal(verify.env.D1_BEFORE, '${{ steps.d1-before.outputs.snapshot }}');
assert.ok(migrate + 1 < workerSteps.indexOf('Deploy Worker'));

const plan = readD1MigrationPlan();
const allApplied = plan.map(({ name }) => name);
const moderationMigration = '0014_ranking_moderation.sql';
assert.equal(plan.find(({ name }) => name === moderationMigration)?.additive, true);
assert.deepEqual(plan.filter(({ additive }) => additive).map(({ name }) => name), [moderationMigration]);
const after = { applied: allApplied, count: 12 };
const before = { applied: allApplied.slice(0, allApplied.indexOf(moderationMigration)), count: 10 };
const currentPlan = plan.slice(0, before.applied.length + 1);
const currentAfter = { ...after, applied: currentPlan.map(({ name }) => name) };
assert.deepEqual(verifyD1After(before, currentAfter, currentPlan), [moderationMigration]);
assert.deepEqual(verifyD1After(before, { ...currentAfter, count: 9 }, currentPlan), [moderationMigration]);
assert.deepEqual(verifyD1After(after, { ...after, count: 13 }, plan), []);
assert.throws(() => verifyD1After(before, before, plan), /complete expected migration list/);
assert.throws(() => verifyD1Before({ applied: ['unreviewed.sql'], count: 1 }, plan), /migration history/);
assert.throws(() => verifyD1Before({ applied: [], count: 1 }, plan), /Unexpected D1 state/);
const editedPlan = currentPlan.map((entry) => entry.name === moderationMigration ? { ...entry, additive: false } : entry);
assert.throws(() => verifyD1After(before, currentAfter, editedPlan), /row count changed/);
assert.doesNotThrow(() => verifyD1After(before, { ...currentAfter, count: 10 }, editedPlan));
assert.doesNotThrow(() => verifyD1After({ applied: [], count: null }, { applied: allApplied, count: 0 }, plan));
assert.equal(pages['release-api'].needs, 'build');
assert.equal(pages['release-api'].if, undefined);
assert.deepEqual(pages.deploy.needs, ['build', 'release-api']);
const releaseSteps = pages.build.steps.map((step) => step.run ?? step.uses);
assert.ok(releaseSteps.some((step) => step.includes('npm run check &&')));
assert.ok(releaseSteps.some((step) => step.includes('npm run test:e2e:ranking')));
const artifactCheck = pages.build.steps.findIndex((step) => step.run === 'npm run check:web-build');
const artifactUpload = pages.build.steps.findIndex((step) => step.uses?.startsWith('actions/upload-pages-artifact@'));
assert.ok(artifactCheck >= 0 && artifactCheck < artifactUpload);
assert.equal(pages.build.steps[artifactCheck].env.EXPO_PUBLIC_RELEASE_ID, '${{ github.sha }}');
assert.equal(pages.build.steps[artifactCheck]['continue-on-error'] ?? false, false);
console.log('Release identity, production gates, and cleanup contracts verified.');
