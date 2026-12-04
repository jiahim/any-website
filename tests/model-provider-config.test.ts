import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveModelProviderConfig, ModelProviderConfigError } from '../app/config/modelProviders.ts';

for (const [label, value] of [
  ['bullet mask', '••••••••'], ['partial mask', '•partial-secret'],
  ['asterisk mask', '********'], ['newline', 'private\nvalue'],
  ['tab', 'private\tvalue'], ['internal space', 'private value'],
  ['non-ASCII placeholder', '中文占位符'],
]) {
  test(`reject malformed model credentials: ${label}`, () => {
    assert.throws(() => resolveModelProviderConfig('free', {
      NODE_ENV: 'test', FREE_MODEL_PROVIDER: 'siliconflow', SILICON_FLOW_API_KEY: value,
    }), (error: unknown) => {
      assert.ok(error instanceof ModelProviderConfigError);
      assert.equal(error.reason, 'invalid_api_key');
      assert.ok(!error.message.includes(value));
      return true;
    });
  });
}

test('valid key is preserved after trimming surrounding whitespace', () => {
  const config = resolveModelProviderConfig('free', {
    NODE_ENV: 'test', FREE_MODEL_PROVIDER: 'siliconflow', SILICON_FLOW_API_KEY: '  sk-valid_local-fixture.123\n',
  });
  assert.equal(config.apiKey, 'sk-valid_local-fixture.123');
});

test('missing credentials retain the existing missing-key classification', () => {
  assert.throws(() => resolveModelProviderConfig('free', {
    NODE_ENV: 'test', FREE_MODEL_PROVIDER: 'siliconflow', SILICON_FLOW_API_KEY: ' \n ',
  }), { reason: 'missing_api_key' });
});
