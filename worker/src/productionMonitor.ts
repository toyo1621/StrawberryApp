import { RANKINGS_API_VERSION } from './generated/rankingContract';
import { getReleaseId } from './http';
import type { Env } from './types';

const MONITOR_NAME = 'production';
const GITHUB_MONITOR_NAME = 'github-schedule';
const GITHUB_MONITOR_MAX_AGE_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;
// workerd rejects redirect: 'error'. Manual mode returns 3xx to the response.ok checks without following it.
const MONITOR_REDIRECT = 'manual';
const COMMIT_SHA = /^[0-9a-f]{40}$/;
class MonitorCheckError extends Error {}

type MonitorState = 'pending' | 'healthy' | 'unhealthy';
type MonitorObservation = { status: MonitorState; details: string };

type MonitorRow = {
  status: MonitorState;
  checked_at: string;
  latency_ms: number;
  details: string;
};

export type ProductionMonitorStatus = {
  status: MonitorState;
  checkedAt: string;
  latencyMs: number;
  details: string;
};

const normalizeBaseUrl = (value: string): string => {
  const url = new URL(value);
  if (url.protocol !== 'https:') {
    throw new MonitorCheckError('The monitored web URL must use HTTPS.');
  }
  return url.toString().replace(/\/$/, '');
};

export const getProductionMonitorStatus = async (
  env: Env,
  monitorName = MONITOR_NAME,
): Promise<ProductionMonitorStatus | null> => {
  const row = await env.DB.prepare(
    `
      SELECT status, checked_at, latency_ms, details
      FROM service_heartbeats
      WHERE monitor_name = ?
    `,
  ).bind(monitorName).first<MonitorRow>();
  return row ? {
    status: row.status,
    checkedAt: row.checked_at,
    latencyMs: row.latency_ms,
    details: row.details,
  } : null;
};

const writeMonitorStatus = async (
  env: Env,
  monitorName: string,
  status: MonitorState,
  checkedAt: string,
  latencyMs: number,
  details: string,
): Promise<void> => {
  await env.DB.prepare(
    `
      INSERT INTO service_heartbeats (monitor_name, status, checked_at, latency_ms, details)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(monitor_name) DO UPDATE SET
        status = excluded.status,
        checked_at = excluded.checked_at,
        latency_ms = excluded.latency_ms,
        details = excluded.details
    `,
  ).bind(monitorName, status, checkedAt, latencyMs, details).run();
};

const notifyTransition = async (
  webhookUrl: string,
  monitorName: string,
  status: Exclude<MonitorState, 'pending'>,
  checkedAt: string,
  details: string,
): Promise<void> => {
  const webhook = new URL(webhookUrl);
  if (webhook.protocol !== 'https:') {
    throw new Error('The monitor webhook must use HTTPS.');
  }
  const response = await fetch(webhook, {
    method: 'POST',
    redirect: MONITOR_REDIRECT,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      service: 'StrawberryApp',
      source: 'cloudflare-cron',
      monitor: monitorName,
      status,
      checkedAt,
      details,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Monitor webhook returned ${response.status}.`);
  }
};

const deliverMonitorTransition = async (
  env: Env,
  monitorName: string,
  status: Exclude<MonitorState, 'pending'>,
  checkedAt: string,
  details: string,
): Promise<void> => {
  const webhookUrl = env.MONITOR_ALERT_WEBHOOK_URL;
  if (!webhookUrl) {return;}

  const deliveryKey = `${monitorName}-notification`;
  const delivered = await getProductionMonitorStatus(env, deliveryKey).catch(() => null);
  const outageWasDelivered = delivered?.status === 'unhealthy';
  if (outageWasDelivered === (status === 'unhealthy')) {return;}

  await notifyTransition(webhookUrl, monitorName, status, checkedAt, details);
  await writeMonitorStatus(env, deliveryKey, status, checkedAt, 0, 'Webhook accepted.');
};

const verifyWebBundles = async (base: URL, html: string): Promise<void> => {
  const paths = [...new Set(
    Array.from(html.matchAll(/<script\b[^>]*\ssrc="([^"]+\.js(?:\?[^"]*)?)"[^>]*>/gi), (match) => match[1]),
  )];
  if (paths.length === 0 || paths.length > 12) {
    throw new MonitorCheckError('The web app shell does not reference the expected startup bundles.');
  }
  await Promise.all(paths.map(async (path) => {
    const asset = new URL(path, base);
    if (asset.origin !== base.origin || !asset.pathname.startsWith(base.pathname)) {
      throw new MonitorCheckError('A web startup bundle is outside the application path.');
    }
    const response = await fetch(asset, {
      method: 'HEAD',
      redirect: MONITOR_REDIRECT,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('javascript')) {
      throw new MonitorCheckError(`A web startup bundle is unavailable or invalid (HTTP ${response.status}).`);
    }
  }));
};

const verifyWebRelease = async (webAppUrl: string): Promise<string> => {
  const base = new URL(`${webAppUrl}/`);
  const [pageResponse, releaseResponse] = await Promise.all([
    fetch(base, {
      headers: { 'cache-control': 'no-cache' },
      redirect: MONITOR_REDIRECT,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }),
    fetch(new URL('release.json', base), {
      headers: { 'cache-control': 'no-cache' },
      redirect: MONITOR_REDIRECT,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }),
  ]);
  if (!pageResponse.ok || !pageResponse.headers.get('content-type')?.includes('text/html')) {
    throw new MonitorCheckError(`The web app returned ${pageResponse.status} without HTML.`);
  }
  if (!releaseResponse.ok) {
    throw new MonitorCheckError(`The web release metadata returned ${releaseResponse.status}.`);
  }
  const release = await releaseResponse.json() as { release?: unknown; apiVersion?: unknown };
  if (typeof release.release !== 'string'
    || !COMMIT_SHA.test(release.release)
    || release.apiVersion !== RANKINGS_API_VERSION) {
    throw new MonitorCheckError('The web release metadata is invalid or incompatible.');
  }
  await verifyWebBundles(base, await pageResponse.text());
  return release.release;
};

const runMonitor = async (
  env: Env,
  monitorName: string,
  check: (previous: ProductionMonitorStatus | null) => Promise<MonitorObservation>,
): Promise<void> => {
  const startedAt = Date.now();
  const checkedAt = new Date().toISOString();
  const previous = await getProductionMonitorStatus(env, monitorName).catch(() => {
    console.error(JSON.stringify({ event: 'production_monitor_heartbeat_read_failed', monitor: monitorName, checkedAt }));
    return null;
  });
  let observation: MonitorObservation;

  try {
    observation = await check(previous);
  } catch (error) {
    observation = { status: 'unhealthy', details: error instanceof MonitorCheckError ? error.message : 'Monitoring check failed.' };
  }

  let { status, details } = observation;
  const latencyMs = Math.max(0, Date.now() - startedAt);
  try {
    await writeMonitorStatus(env, monitorName, status, checkedAt, latencyMs, details);
  } catch {
    console.error(JSON.stringify({ event: 'production_monitor_heartbeat_write_failed', monitor: monitorName, checkedAt }));
    if (status !== 'unhealthy' && monitorName === MONITOR_NAME) {
      status = 'unhealthy';
      details = 'The D1 monitor heartbeat could not be recorded.';
    }
  }
  if (status === 'pending') {
    console.warn(JSON.stringify({ event: 'production_monitor_release_pending', monitor: monitorName, checkedAt, details }));
    return;
  }
  if (status === 'unhealthy') {
    console.error(JSON.stringify({ event: 'production_monitor_failed', monitor: monitorName, checkedAt, latencyMs, details }));
  } else if (previous?.status === 'unhealthy') {
    console.warn(JSON.stringify({ event: 'production_monitor_recovered', monitor: monitorName, checkedAt, latencyMs }));
  }

  try {
    await deliverMonitorTransition(env, monitorName, status, checkedAt, details);
  } catch {
    console.error(JSON.stringify({
      event: 'production_monitor_notification_failed',
      monitor: monitorName,
    }));
  }
  if (status === 'unhealthy' && monitorName === MONITOR_NAME) {
    throw new Error(`Production monitor failed: ${details}`);
  }
};

export const runProductionMonitor = async (env: Env): Promise<void> => {
  if (!env.WEB_APP_URL) {return;}
  const webAppUrl = env.WEB_APP_URL;
  await runMonitor(env, MONITOR_NAME, async (previous) => {
    const [database, release] = await Promise.all([
      Promise.resolve().then(() => env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>())
        .catch(() => {throw new MonitorCheckError('The D1 health query failed.');}),
      verifyWebRelease(normalizeBaseUrl(webAppUrl)),
    ]);
    if (database?.ok !== 1) {throw new MonitorCheckError('The D1 health query failed.');}
    const apiRelease = getReleaseId(env);
    if (env.CF_VERSION_METADATA && !COMMIT_SHA.test(apiRelease)) {
      throw new MonitorCheckError('The Worker is missing its Git release tag.');
    }
    if (COMMIT_SHA.test(apiRelease) && release !== apiRelease) {
      const details = `Release mismatch: web=${release} api=${apiRelease}`;
      // Workers deploy first. Do not page on the first observation during that rollout window.
      const repeated = previous?.status === 'pending' && previous.details === details;
      return { status: repeated || previous?.status === 'unhealthy' ? 'unhealthy' : 'pending', details };
    }
    return { status: 'healthy', details: `web_release=${release}` };
  });
};

export const runGithubScheduleMonitor = async (env: Env): Promise<void> => {
  if (!env.GITHUB_MONITOR_RUNS_URL) {return;}
  const runsUrl = env.GITHUB_MONITOR_RUNS_URL;
  await runMonitor(env, GITHUB_MONITOR_NAME, async () => {
    const url = new URL(runsUrl);
    if (url.protocol !== 'https:' || url.hostname !== 'api.github.com') {
      throw new MonitorCheckError('GitHub schedule monitoring requires the public GitHub API.');
    }
    const earliestCreated = new Date(Date.now() - GITHUB_MONITOR_MAX_AGE_MS).toISOString();
    for (const [key, value] of Object.entries({
      branch: 'main', event: 'schedule', status: 'success', per_page: '1', created: `>=${earliestCreated}`,
    })) {
      url.searchParams.set(key, value);
    }
    const response = await fetch(url, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'StrawberryApp-Production-Monitor' },
      redirect: MONITOR_REDIRECT,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {throw new MonitorCheckError(`GitHub schedule check returned ${response.status}.`);}
    const data = await response.json() as { workflow_runs?: { created_at?: string }[] };
    const createdAt = Date.parse(data.workflow_runs?.[0]?.created_at ?? '');
    const ageMs = Date.now() - createdAt;
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > GITHUB_MONITOR_MAX_AGE_MS) {
      throw new MonitorCheckError('No successful scheduled GitHub monitor run in the last 60 minutes.');
    }
    return { status: 'healthy', details: `last_success=${new Date(createdAt).toISOString()}` };
  });
};
