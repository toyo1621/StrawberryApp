import { fetch as expoFetch } from 'expo/fetch';

export const rankingFetch = (url: string, init: RequestInit): Promise<Response> => (
  expoFetch(url, { ...init, body: init.body ?? undefined, signal: init.signal ?? undefined })
);
