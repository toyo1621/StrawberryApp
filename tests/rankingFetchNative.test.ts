import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

test('the native transport forwards security options and normalizes null request fields', async () => {
  const source = readFileSync('src/services/rankingFetch.native.ts', 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  let receivedUrl = '';
  let receivedInit: RequestInit | undefined;
  const exports: Record<string, unknown> = {};
  runInNewContext(compiled, { exports, require: (name: string) => {
    assert.equal(name, 'expo/fetch');
    return { fetch: async (url: string, init: RequestInit) => {
      receivedUrl = url; receivedInit = init; return { ok: true };
    } };
  } });
  const rankingFetch = exports.rankingFetch as (url: string, init: RequestInit) => Promise<Response>;
  await rankingFetch('https://api.test/scores', { method: 'POST', body: null, signal: null, redirect: 'error', credentials: 'omit' });
  assert.equal(receivedUrl, 'https://api.test/scores');
  assert.equal(receivedInit?.method, 'POST');
  assert.equal(receivedInit?.body, undefined);
  assert.equal(receivedInit?.signal, undefined);
  assert.equal(receivedInit?.redirect, 'error');
  assert.equal(receivedInit?.credentials, 'omit');
});
