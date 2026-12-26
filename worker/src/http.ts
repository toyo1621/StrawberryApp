import type { Env } from './types';
import { RANKINGS_API_VERSION } from './generated/rankingContract';

const MAX_REQUEST_BODY_BYTES = 2_048;
const MAX_DRAIN_BODY_BYTES = 65_536;
const REQUEST_BODY_TIMEOUT_MS = 15_000;
const DEFAULT_ALLOWED_ORIGINS = [
  'https://toyo1621.github.io',
  'http://localhost:3000',
  'http://localhost:8081',
  'http://localhost:19006',
];
const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,96}$/;

export const getReleaseId = (env?: Env) => (
  env?.CF_VERSION_METADATA?.tag || env?.CF_VERSION_METADATA?.id || 'development'
);

export const getRequestId = (request: Request): string => {
  const candidate = request.headers.get('cf-ray') ?? '';
  return SAFE_REQUEST_ID_PATTERN.test(candidate) ? candidate : crypto.randomUUID();
};

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

const getConfiguredOrigins = (env?: Env): string[] => {
  const configured = env?.ALLOWED_ORIGINS
    ?.split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  return configured?.length ? configured : DEFAULT_ALLOWED_ORIGINS;
};

const getAllowedOrigin = (origin?: string, env?: Env): string => {
  if (!origin) {
    return '*';
  }

  const allowed = getConfiguredOrigins(env);
  return allowed.includes(origin) ? origin : allowed[0];
};

export const isAllowedOrigin = (origin?: string, env?: Env): boolean => (
  Boolean(origin && getConfiguredOrigins(env).includes(origin))
);

export const setCorsHeaders = (headers: Headers, origin?: string, env?: Env): void => {
  headers.set('access-control-allow-origin', getAllowedOrigin(origin, env));
  headers.set('access-control-allow-methods', 'GET,POST,DELETE,OPTIONS');
  headers.set('access-control-allow-headers', 'authorization,content-type');
  headers.set(
    'access-control-expose-headers',
    'retry-after,x-api-version,x-d1-primary,x-d1-region,x-rankings-cache,x-release-id,x-request-id',
  );
  headers.set('access-control-max-age', '86400');
  headers.append('vary', 'Origin');
};

export const setSecurityHeaders = (headers: Headers): void => {
  headers.set('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('x-frame-options', 'DENY');
};

export const json = (
  data: unknown,
  init: ResponseInit = {},
  origin?: string,
  env?: Env,
): Response => {
  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json; charset=utf-8');
  setSecurityHeaders(headers);
  headers.set('x-api-version', String(RANKINGS_API_VERSION));
  headers.set('x-release-id', getReleaseId(env));
  setCorsHeaders(headers, origin, env);

  return new Response(JSON.stringify(data), { ...init, headers });
};

export const requireAllowedBrowserOrigin = (origin: string | undefined, env: Env): void => {
  if (origin && !isAllowedOrigin(origin, env)) {
    throw new HttpError(403, 'Browser write requests require an allowed origin.');
  }
};

export const runAfterResponse = async (
  context: ExecutionContext | undefined,
  operation: Promise<void>,
  failureMessage: string,
): Promise<void> => {
  const guarded = operation.catch(() => {console.warn(failureMessage);});
  if (context) {context.waitUntil(guarded); return;}
  await guarded;
};

export const readJsonBody = async (
  request: Request,
): Promise<Record<string, unknown> | null> => {
  const contentType = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (contentType !== 'application/json') {
    throw new HttpError(415, 'Content-Type must be application/json.');
  }

  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BODY_BYTES) {
    throw new HttpError(413, 'Request body is too large.');
  }

  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let bytesRead = 0;
  let oversized = false;
  if (reader) {
    const cancel = () => {void reader.cancel().catch(() => undefined);};
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {break;}
        bytesRead += value.byteLength;
        if (bytesRead > MAX_DRAIN_BODY_BYTES) {
          throw new HttpError(413, 'Request body is too large.');
        }
        if (oversized) {continue;}
        if (bytesRead > MAX_REQUEST_BODY_BYTES) {oversized = true; continue;}
        chunks.push(decoder.decode(value, { stream: true }));
      }
    };
    try {
      await Promise.race([read(), new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(oversized
          ? new HttpError(413, 'Request body is too large.')
          : new HttpError(408, 'Request body timed out.')), REQUEST_BODY_TIMEOUT_MS);
      })]);
      if (!oversized) {chunks.push(decoder.decode());}
    } catch (error) {
      cancel();
      throw error;
    } finally {
      if (timeout !== undefined) {clearTimeout(timeout);}
      reader.releaseLock();
    }
  }
  if (oversized) {throw new HttpError(413, 'Request body is too large.');}
  const text = chunks.join('');

  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON.');
  }
};
