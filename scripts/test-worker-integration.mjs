import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import http from 'node:http';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const wrangler = resolve(root, 'node_modules/.bin/wrangler');
const port = 8_700 + (process.pid % 500);
const baseUrl = `http://127.0.0.1:${port}`;
const playerToken = crypto.randomUUID();
const secondPlayerToken = crypto.randomUUID();
const submissionId = crypto.randomUUID();
const secondSubmissionId = crypto.randomUUID();
const renamedSubmissionId = crypto.randomUUID();
const authorization = `Bearer ${playerToken}`;
const secondAuthorization = `Bearer ${secondPlayerToken}`;
const moderatorToken = crypto.randomUUID();
const moderatorHeaders = { authorization: `Bearer ${moderatorToken}`, 'content-type': 'application/json' };
const userAgent = `integration-${crypto.randomUUID()}`;
let processOutput = '';

const worker = spawn(wrangler, [
  'dev',
  '--config', resolve(root, 'worker/wrangler.toml'),
  '--local',
  '--ip', '127.0.0.1',
  '--port', String(port),
  '--persist-to', resolve(root, '.tmp/d1-schema-test'),
  '--var', 'RATE_LIMIT_SALT:integration-test-rate-limit-salt',
  '--var', `MODERATION_ADMIN_TOKEN:${moderatorToken}`,
  '--log-level', 'error',
  '--show-interactive-dev-session=false',
], {
  cwd: root,
  env: { ...process.env, WRANGLER_LOG_PATH: resolve(root, '.tmp/wrangler-integration.log') },
  stdio: ['ignore', 'pipe', 'pipe'],
});

for (const stream of [worker.stdout, worker.stderr]) {
  stream.on('data', (chunk) => {
    processOutput = `${processOutput}${chunk}`.slice(-12_000);
  });
}

const request = async (path, init = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { accept: 'application/json', 'user-agent': userAgent, ...init.headers },
    signal: AbortSignal.timeout(5_000),
  });
  const text = await response.text();
  let body;
  try {body = JSON.parse(text);} catch {throw new Error(`Worker returned non-JSON (${response.status}): ${text.slice(0, 200)}`);}
  return { response, body };
};

const waitForWorker = async () => {
  let lastError;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (worker.exitCode !== null) {
      throw new Error(`Local Worker exited early (${worker.exitCode}).\n${processOutput}`);
    }
    try {
      const result = await request('/health');
      if (result.response.ok && result.body.ok === true) {
        return;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error(`Local Worker did not become ready: ${lastError}\n${processOutput}`);
};

const stalledRequest = (size) => new Promise((resolveResult, reject) => {
  const started = performance.now();
  const outgoing = http.request(`${baseUrl}/scores`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': userAgent },
  }, (response) => {
    let text = '';
    response.setEncoding('utf8');
    response.on('data', (chunk) => {text += chunk;});
    response.on('end', () => resolveResult({ status: response.statusCode, body: JSON.parse(text),
      apiVersion: response.headers['x-api-version'], elapsedMs: performance.now() - started }));
  });
  outgoing.setTimeout(25_000, () => outgoing.destroy(new Error('Stalled request did not receive a response.')));
  outgoing.on('error', reject);
  outgoing.write('a'.repeat(size));
});

try {
  await waitForWorker();

  const [stalled, stalledOversized] = await Promise.all([stalledRequest(1), stalledRequest(2_049)]);
  assert.equal(stalled.status, 408);
  assert.equal(stalled.body.error, 'Request body timed out.');
  assert.equal(stalledOversized.status, 413);
  assert.equal(stalledOversized.body.error, 'Request body is too large.');
  for (const result of [stalled, stalledOversized]) {
    assert.equal(result.apiVersion, '5');
    assert.ok(result.elapsedMs >= 14_000 && result.elapsedMs < 25_000);
  }
  const oversizedBody = new ReadableStream({
    start(controller) {
      for (let index = 0; index < 4; index += 1) {controller.enqueue(new Uint8Array(1_024).fill(0x61));}
      controller.close();
    },
  });
  const oversized = await request('/scores', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: oversizedBody, duplex: 'half',
  });
  assert.equal(oversized.response.status, 413);
  const largeBody = new ReadableStream({
    start(controller) {controller.enqueue(new Uint8Array(131_072).fill(0x61)); controller.close();},
  });
  const large = await request('/scores', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: largeBody, duplex: 'half',
  });
  assert.equal(large.response.status, 413);
  const declaredOversized = await request('/scores', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: 'a'.repeat(4_096),
  });
  assert.equal(declaredOversized.response.status, 413);

  const sessionResult = await request('/game-sessions', {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ gameType: 'island_rush', islandRegion: 'shikoku' }),
  });
  assert.equal(sessionResult.response.status, 201);
  assert.equal(sessionResult.body.islandRegion, 'shikoku');

  const scorePayload = {
    submissionId,
    gameSessionId: sessionResult.body.id,
    playerName: '統合テスト',
    score: 1,
    gameType: 'island_rush',
    islandRegion: 'shikoku',
    durationMs: 1_000,
  };
  const scoreResult = await request('/scores', {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify(scorePayload),
  });
  assert.equal(scoreResult.response.status, 201);
  assert.equal(scoreResult.body.id, submissionId);

  const retryResult = await request('/scores', {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify(scorePayload),
  });
  assert.equal(retryResult.response.status, 200);

  assert.match(sessionResult.body.id, /^[0-9a-f-]{36}$/i);
  const cleanupResult = JSON.parse(execFileSync(wrangler, [
    'd1', 'execute', 'strawberry-rankings', '--config', resolve(root, 'worker/wrangler.toml'),
    '--local', '--persist-to', resolve(root, '.tmp/d1-schema-test'), '--json',
    '--command', `DELETE FROM game_sessions WHERE id = '${sessionResult.body.id}' RETURNING id`,
  ], { cwd: root, env: process.env, encoding: 'utf8', stdio: 'pipe' }));
  assert.deepEqual(cleanupResult[0].results, [{ id: sessionResult.body.id }]);
  const retryAfterCleanup = await request('/scores', {
    method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify(scorePayload),
  });
  assert.equal(retryAfterCleanup.response.status, 200);
  assert.equal(retryAfterCleanup.body.id, submissionId);

  const secondSessionResult = await request('/game-sessions', {
    method: 'POST',
    headers: { authorization: secondAuthorization, 'content-type': 'application/json' },
    body: JSON.stringify({ gameType: 'island_rush', islandRegion: 'shikoku' }),
  });
  assert.equal(secondSessionResult.response.status, 201);
  const secondScoreResult = await request('/scores', {
    method: 'POST',
    headers: { authorization: secondAuthorization, 'content-type': 'application/json' },
    body: JSON.stringify({
      ...scorePayload,
      submissionId: secondSubmissionId,
      gameSessionId: secondSessionResult.body.id,
      score: 2,
    }),
  });
  assert.equal(secondScoreResult.response.status, 201);

  const renamedSessionResult = await request('/game-sessions', {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ gameType: 'island_rush', islandRegion: 'shikoku' }),
  });
  assert.equal(renamedSessionResult.response.status, 201);
  const renamedScoreResult = await request('/scores', {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({
      ...scorePayload,
      submissionId: renamedSubmissionId,
      gameSessionId: renamedSessionResult.body.id,
      playerName: '統合テスト改名後',
      score: 3,
    }),
  });
  assert.equal(renamedScoreResult.response.status, 201);

  const rankingsResult = await request('/rankings?gameType=island_rush&islandRegion=shikoku&period=all');
  assert.equal(rankingsResult.response.status, 200);
  const ownedRankingIds = rankingsResult.body
    .filter((entry) => [submissionId, secondSubmissionId, renamedSubmissionId].includes(entry.id))
    .map((entry) => entry.id);
  assert.deepEqual(ownedRankingIds, [renamedSubmissionId, secondSubmissionId]);

  const concurrentReads = await Promise.all(
    Array.from({ length: 32 }, () => request(
      '/rankings?gameType=island_rush&islandRegion=shikoku&period=all&limit=3',
    )),
  );
  assert.equal(concurrentReads.every(({ response }) => response.status === 200), true);
  assert.equal(concurrentReads.every(({ body }) => Array.isArray(body)), true);

  const blocked = await request('/players/me/blocks', {
    method: 'POST', headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ rankingId: secondSubmissionId }),
  });
  assert.equal(blocked.response.status, 200);
  assert.equal(blocked.body.length, 1);
  const personalized = await request('/rankings?gameType=island_rush&islandRegion=shikoku', { headers: { authorization } });
  assert.equal(personalized.body.some((entry) => entry.id === secondSubmissionId), false);
  const publicAfterBlock = await request('/rankings?gameType=island_rush&islandRegion=shikoku');
  assert.equal(publicAfterBlock.body.some((entry) => entry.id === secondSubmissionId), true);
  const report = await request('/ranking-reports', {
    method: 'POST', headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ rankingId: secondSubmissionId, reason: 'offensive' }),
  });
  assert.equal(report.body.status, 'received');
  assert.equal((await request('/moderation/reports', { headers: { authorization } })).response.status, 403);
  const hidden = await request('/moderation/reports', {
    method: 'POST', headers: moderatorHeaders,
    body: JSON.stringify({ reportId: report.body.id, decision: 'hide' }),
  });
  assert.equal(hidden.response.status, 200);
  const publicAfterHide = await request('/rankings?gameType=island_rush&islandRegion=shikoku');
  assert.equal(publicAfterHide.body.some((entry) => entry.id === secondSubmissionId), false);
  assert.equal((await request('/game-sessions', {
    method: 'POST', headers: { authorization: secondAuthorization, 'content-type': 'application/json' },
    body: JSON.stringify({ gameType: 'color_rush' }),
  })).response.status, 403);
  assert.equal((await request('/moderation/reports', {
    method: 'POST', headers: moderatorHeaders,
    body: JSON.stringify({ reportId: report.body.id, decision: 'restore' }),
  })).response.status, 200);
  const ngRules = await request('/moderation/name-rules', {
    method: 'POST', headers: moderatorHeaders, body: JSON.stringify({ term: '統合テスト', matchType: 'exact' }),
  });
  assert.equal(ngRules.response.status, 200);
  const masked = await request('/rankings?gameType=island_rush&islandRegion=shikoku');
  assert.equal(masked.body.find((entry) => entry.id === secondSubmissionId).playerName, '非公開の名前');
  await request('/moderation/name-rules', {
    method: 'DELETE', headers: moderatorHeaders, body: JSON.stringify({ ruleId: ngRules.body[0].id }),
  });
  assert.equal((await request('/players/me/blocks', {
    method: 'DELETE', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify({ blockId: blocked.body[0].id }),
  })).response.status, 200);

  const historyResult = await request('/players/me/history?gameType=island_rush', {
    headers: { authorization },
  });
  assert.equal(historyResult.response.status, 200);
  assert.equal(historyResult.body.some((entry) => entry.id === submissionId), true);
  assert.equal(historyResult.body.some((entry) => entry.id === renamedSubmissionId), true);
  assert.equal(historyResult.body.some((entry) => entry.id === secondSubmissionId), false);

  const secondHistoryResult = await request('/players/me/history?gameType=island_rush', {
    headers: { authorization: secondAuthorization },
  });
  assert.deepEqual(secondHistoryResult.body.map((entry) => entry.id), [secondSubmissionId]);

  const openSession = await request('/game-sessions', {
    method: 'POST', headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ gameType: 'island_rush', islandRegion: 'shikoku' }),
  });
  assert.equal(openSession.response.status, 201);
  const blockAuthor = await request('/players/me/blocks', {
    method: 'POST', headers: { authorization: secondAuthorization, 'content-type': 'application/json' },
    body: JSON.stringify({ rankingId: renamedSubmissionId }),
  });
  assert.equal(blockAuthor.response.status, 200);
  const reportAuthor = await request('/ranking-reports', {
    method: 'POST', headers: { authorization: secondAuthorization, 'content-type': 'application/json' },
    body: JSON.stringify({ rankingId: renamedSubmissionId, reason: 'other' }),
  });
  assert.equal(reportAuthor.response.status, 200);
  const deleteResult = await request('/players/me/scores', {
    method: 'DELETE',
    headers: { authorization },
  });
  assert.equal(deleteResult.response.status, 200);
  assert.equal(deleteResult.body.deleted, 2);
  const anonymizedBlocks = await request('/players/me/blocks', { headers: { authorization: secondAuthorization } });
  assert.equal(anonymizedBlocks.body.find((block) => block.id === blockAuthor.body[0].id)?.playerName, '削除済みユーザー');
  const moderationQueue = await request('/moderation/reports', { headers: moderatorHeaders });
  assert.equal(moderationQueue.body.find((entry) => entry.id === reportAuthor.body.id)?.playerName, '削除済みユーザー');
  assert.equal((await request('/players/me/blocks', {
    method: 'DELETE', headers: { authorization: secondAuthorization, 'content-type': 'application/json' },
    body: JSON.stringify({ blockId: blockAuthor.body[0].id }),
  })).response.status, 200);

  const obsoleteSubmission = await request('/scores', {
    method: 'POST', headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ ...scorePayload, submissionId: crypto.randomUUID(), gameSessionId: openSession.body.id }),
  });
  assert.equal(obsoleteSubmission.response.status, 400);
  assert.equal(obsoleteSubmission.body.error, 'Game session was not found.');
  assert.equal(obsoleteSubmission.body.code, 'GAME_SESSION_NOT_FOUND');

  const deletedHistoryResult = await request('/players/me/history?gameType=island_rush', {
    headers: { authorization },
  });
  assert.deepEqual(deletedHistoryResult.body, []);

  const rankingAfterDelete = await request('/rankings?gameType=island_rush&islandRegion=shikoku&period=all');
  assert.equal(rankingAfterDelete.body.some((entry) => entry.id === renamedSubmissionId), false);
  assert.equal(rankingAfterDelete.body.some((entry) => entry.id === secondSubmissionId), true);

  const millisecondsLeft = 15_000 - (Date.now() % 15_000);
  if (millisecondsLeft < 5_000) {await new Promise((resolveDelay) => setTimeout(resolveDelay, millisecondsLeft + 100));}
  const limitHeaders = { authorization, 'content-type': 'application/json', 'user-agent': `integration-limit-${crypto.randomUUID()}` };
  const invalidSessionScore = JSON.stringify({ ...scorePayload, submissionId: crypto.randomUUID(), gameSessionId: crypto.randomUUID() });
  const scoreAttempts = await Promise.all(Array.from({ length: 12 }, () => (
    request('/scores', { method: 'POST', headers: limitHeaders, body: invalidSessionScore })
  )));
  assert.equal(scoreAttempts.filter(({ response }) => response.status === 400).length, 8);
  assert.equal(scoreAttempts.filter(({ response }) => response.status === 429).length, 4);
  assert.equal(scoreAttempts.filter(({ response }) => response.status === 429)
    .every(({ response }) => response.headers.get('retry-after') === '60'), true);
  assert.equal((await request('/game-sessions', {
    method: 'POST', headers: limitHeaders, body: JSON.stringify({ gameType: 'strawberry_rush' }),
  })).response.status, 201);
  console.log('Local Worker/D1 integration passed: owner ranking, 32 concurrent reads, atomic retry, private history/deletion, report, private block, moderation/restore, automatic NG masking, deleted-name anonymization, concurrent score attempt limit.');
} finally {
  if (worker.exitCode === null) {
    for (const cleanupAuthorization of [authorization, secondAuthorization]) {
      try {
        await request('/players/me/scores', {
          method: 'DELETE',
          headers: { authorization: cleanupAuthorization },
        });
      } catch {
        // The integration assertion is more useful than cleanup noise.
      }
    }
  }
  if (worker.exitCode === null) {
    worker.kill('SIGTERM');
    await Promise.race([
      new Promise((resolveExit) => worker.once('exit', resolveExit)),
      new Promise((resolveTimeout) => setTimeout(resolveTimeout, 5_000)),
    ]);
  }
}
