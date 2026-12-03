import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { extractSocialKeywords } from '../app/lib/socialKeywordModel.ts';
import { getSafeModelErrorDetails } from '../app/lib/modelRequestDiagnostics.ts';

const titles = [{ source: 'weibo' as const, title: '火星采样取得进展' }];

function setup(t: TestContext, apiKey = 'test-secret') {
  const previousProvider = process.env.FREE_MODEL_PROVIDER;
  const previousKey = process.env.SILICON_FLOW_API_KEY;
  process.env.FREE_MODEL_PROVIDER = 'siliconflow';
  process.env.SILICON_FLOW_API_KEY = apiKey;
  t.after(() => {
    if (previousProvider === undefined) delete process.env.FREE_MODEL_PROVIDER;
    else process.env.FREE_MODEL_PROVIDER = previousProvider;
    if (previousKey === undefined) delete process.env.SILICON_FLOW_API_KEY;
    else process.env.SILICON_FLOW_API_KEY = previousKey;
  });
  const logs: string[] = [];
  t.mock.method(console, 'warn', (...args: unknown[]) => logs.push(JSON.stringify(args)));
  return logs;
}

test('valid model request preserves protocol and extracts the original keyword', async t => {
  setup(t);
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer test-secret');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.ok(init.signal);
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, 'Qwen/Qwen3-8B');
    assert.equal(body.enable_thinking, false);
    assert.equal(body.max_tokens, 1600);
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '[{"id":1,"keyword":"火星采样"}]' } }] });
  });
  assert.deepEqual(await extractSocialKeywords(titles), [{ path: '火星采样', source: 'weibo' }]);
});

test('malformed authorization is classified before fetch without logging its value', async t => {
  const logs = setup(t, 'private-marker\ninvalid-header');
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('must not fetch'); });
  await assert.rejects(extractSocialKeywords(titles));
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.match(logs.join(''), /invalid_request_headers/);
  assert.doesNotMatch(logs.join(''), /private-marker|invalid-header|火星/);
});

test('wrapped network failure logs only an allowlisted code and preserves failure', async t => {
  const logs = setup(t);
  const cause = Object.assign(new Error('private cause text'), { code: 'ECONNRESET' });
  const failure = new TypeError('private request text', { cause });
  t.mock.method(globalThis, 'fetch', async () => { throw failure; });
  await assert.rejects(extractSocialKeywords(titles), error => error === failure);
  assert.match(logs.join(''), /ECONNRESET/);
  assert.match(logs.join(''), /request_failed/);
  assert.doesNotMatch(logs.join(''), /private|test-secret|火星/);
});

test('HTTP failures retain status and do not log upstream response bodies', async t => {
  const logs = setup(t);
  t.mock.method(globalThis, 'fetch', async () => new Response('private upstream body', { status: 401 }));
  await assert.rejects(extractSocialKeywords(titles));
  assert.match(logs.join(''), /http_error/);
  assert.match(logs.join(''), /401/);
  assert.doesNotMatch(logs.join(''), /private upstream|test-secret/);
});

test('unknown error names and codes cannot leak attacker-controlled values', () => {
  const failure = Object.assign(new Error('secret message'), { name: 'SECRET_NAME', code: 'SECRET_CODE' });
  assert.deepEqual(getSafeModelErrorDetails(failure), { errorType: undefined });
  assert.deepEqual(getSafeModelErrorDetails('secret string'), {});
});


test('request timeout retains its fixed reason without logging the abort message', async t => {
  const logs = setup(t);
  const failure = new DOMException('private timeout detail', 'TimeoutError');
  t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort(failure));
  t.mock.method(globalThis, 'fetch', async () => { throw failure; });
  await assert.rejects(extractSocialKeywords(titles));
  assert.match(logs.join(''), /timeout/);
  assert.doesNotMatch(logs.join(''), /private timeout|test-secret/);
});
