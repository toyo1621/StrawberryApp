import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const heartbeatQuery = (run, repository) => {
  if (!repository || run?.head_repository?.full_name !== repository || run.head_branch !== 'main'
    || run.event !== 'schedule' || run.status !== 'completed' || run.conclusion !== 'success'
    || run.path !== '.github/workflows/monitor-production.yml' || !Number.isSafeInteger(run.id) || run.id <= 0) {
    throw new Error('Only successful scheduled production checks on main may update the heartbeat.');
  }
  // updated_at reflects retries and would hide gaps in the original schedule.
  const created = Date.parse(run.created_at);
  if (!Number.isFinite(created) || created > Date.now()) {throw new Error('Invalid monitor creation time.');}
  return {
    sql: `INSERT INTO service_heartbeats (monitor_name, status, checked_at, latency_ms, details)
      VALUES ('github-schedule-source', 'healthy', ?, 0, ?)
      ON CONFLICT(monitor_name) DO UPDATE SET checked_at = excluded.checked_at,
        status = excluded.status, details = excluded.details
      WHERE excluded.checked_at > service_heartbeats.checked_at`,
    params: [new Date(created).toISOString(), `run=${run.id}`],
  };
};

export async function recordSuccess(run, env, send = fetch) {
  const query = heartbeatQuery(run, env.GITHUB_REPOSITORY);
  const { CLOUDFLARE_ACCOUNT_ID: account, D1_DATABASE_ID: database, CLOUDFLARE_API_TOKEN: token } = env;
  if (!account || !database || !token) {throw new Error('Missing D1 configuration.');}
  const response = await send(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}/query`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(query),
  });
  const result = response.ok ? await response.json() : null;
  if (!result?.success || result.result?.[0]?.success !== true) {
    throw new Error(`D1 heartbeat write failed (HTTP ${response.status}).`);
  }
  console.log(`Scheduled monitor run ${run.id}: ${query.params[0]}, changed: ${result.result[0].meta?.changes}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await recordSuccess(JSON.parse(await readFile(process.argv[2], 'utf8')), process.env);
}
