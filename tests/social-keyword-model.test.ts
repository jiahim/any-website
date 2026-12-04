import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { extractSocialKeywords } from '../app/lib/socialKeywordModel.ts';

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

test('malformed credentials are rejected before fetch without logging their value', async t => {
  const logs = setup(t, '•private-marker');
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('must not fetch'); });
  await assert.rejects(extractSocialKeywords(titles));
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.match(logs.join(''), /invalid_api_key/);
  assert.doesNotMatch(logs.join(''), /private-marker|•|火星/);
});
