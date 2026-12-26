import { RankingPostingDisabledError, withRankingPostingAllowed } from './settingsService';
import { rankingFetch } from './rankingFetch';

const API_TIMEOUT_MS = 6_000;
const API_ATTEMPTS = 2;
const MAX_RETRY_DELAY_MS = 2_000;
const rankingsApiUrl = (process.env.EXPO_PUBLIC_RANKINGS_API_URL || '').replace(/\/+$/, '');

export const hasRankingsApi = (): boolean => rankingsApiUrl.length > 0;

export class RankingsApiError extends Error {
  constructor(
    message: string,
    public status?: number,
    public retryAfterMs?: number,
    public code?: string,
  ) {
    super(message);
  }
}

export const isRankingModerationError = (error: unknown): error is RankingsApiError => (
  error instanceof RankingsApiError && ['NAME_NOT_ALLOWED', 'PLAYER_RESTRICTED'].includes(error.code ?? '')
);

const isRetryableStatus = (status: number | undefined): boolean => (
  status === undefined
  || status === 408
  || status === 429
  || (status >= 500 && status <= 599)
);

export const isTemporaryApiFailure = (error: unknown): boolean => {
  if (error instanceof RankingPostingDisabledError) {return false;}
  const status = error instanceof RankingsApiError ? error.status : undefined;
  return isRetryableStatus(status);
};

export const buildQuery = (params: Record<string, string | number | undefined>): string => {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined) {
      query.set(key, String(value));
    }
  });
  const serialized = query.toString();
  return serialized ? `?${serialized}` : '';
};

const wait = (durationMs: number): Promise<void> => {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
};

const parseRetryAfter = (value: string | null): number | undefined => {
  if (!value) {
    return undefined;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1_000;
  }
  const date = Date.parse(value);
  if (!Number.isFinite(date)) {
    return undefined;
  }
  return Math.max(0, date - Date.now());
};

const getRetryDelay = (error: unknown, attempt: number): number => {
  if (error instanceof RankingsApiError && error.retryAfterMs !== undefined) {
    return error.retryAfterMs;
  }
  const exponentialDelay = 250 * (2 ** attempt);
  const jitter = Math.floor(Math.random() * 100);
  return Math.min(exponentialDelay + jitter, MAX_RETRY_DELAY_MS);
};

const requestOnce = async <T>(
  path: string,
  parse: (value: unknown, response: Response) => T,
  init: RequestInit,
  timeoutMs: number,
  beforePost?: () => Promise<boolean>,
): Promise<T> => {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (init.signal?.aborted) {cancel();} else {init.signal?.addEventListener('abort', cancel, { once: true });}
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(init.headers);
    if (!headers.has('accept')) {headers.set('accept', 'application/json');}
    if (init.body && !headers.has('content-type')) {headers.set('content-type', 'application/json');}
    const dispatch = () => rankingFetch(`${rankingsApiUrl}${path}`, {
      ...init,
      redirect: 'error',
      credentials: 'omit',
      signal: controller.signal,
      headers,
    });
    // Do not hold the preferences lock until the server responds: a sent request cannot be unsent.
    const response = init.method === 'POST' && (path === '/scores' || path === '/game-sessions')
      ? await withRankingPostingAllowed(async () => {
        if (beforePost && !await beforePost()) {throw new RankingPostingDisabledError();}
        return { sent: dispatch() };
      }).then(({ sent }) => sent)
      : await dispatch();
    const body = await response.json().catch(() => null) as unknown;
    if (!response.ok) {
      const message = body && typeof body === 'object' && 'error' in body
        ? String((body as { error: unknown }).error)
        : 'Rankings API request failed.';
      throw new RankingsApiError(
        message,
        response.status,
        parseRetryAfter(response.headers.get('retry-after')),
        body && typeof body === 'object' && 'code' in body && typeof body.code === 'string' ? body.code : undefined,
      );
    }
    return parse(body, response);
  } finally {
    clearTimeout(timeout);
    init.signal?.removeEventListener('abort', cancel);
  }
};

export const apiRequest = async <T>(
  path: string,
  parse: (value: unknown, response: Response) => T,
  init: RequestInit = {},
  policy: { attempts?: number; timeoutMs?: number; beforePost?: () => Promise<boolean> } = {},
): Promise<T> => {
  if (!hasRankingsApi()) {
    throw new RankingsApiError('Rankings API URL is not configured.');
  }

  let lastError: unknown;
  const attempts = policy.attempts ?? API_ATTEMPTS;
  const timeoutMs = policy.timeoutMs ?? API_TIMEOUT_MS;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await requestOnce(path, parse, init, timeoutMs, policy.beforePost);
    } catch (error) {
      if (attempt > 0 && error instanceof RankingPostingDisabledError) {
        throw new RankingPostingDisabledError(true);
      }
      lastError = error;
      if (init.signal?.aborted || !isTemporaryApiFailure(error) || attempt === attempts - 1) {
        throw error;
      }
      const delay = getRetryDelay(error, attempt);
      if (delay > MAX_RETRY_DELAY_MS) {throw error;}
      await wait(delay);
      if (init.signal?.aborted) {throw error;}
    }
  }

  throw lastError instanceof Error ? lastError : new RankingsApiError('Rankings API request failed.');
};
