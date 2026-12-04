// Run against an isolated local Next.js server; API responses are controlled in-browser.
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node tests/site-feedback-ui.mjs
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.FEEDBACK_UAT_URL || 'http://127.0.0.1:3159';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Local UAT only');
const output = process.env.FEEDBACK_UAT_OUTPUT || '/tmp/feedback-submit-uat';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
const page = await browser.newPage({ userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36 LocalUAT', viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(8000);
const requests = [];
const errors = [];
page.on('pageerror', error => errors.push(error.message));
let respond;
await page.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.origin !== new URL(base).origin) return route.abort();
  if (url.pathname === '/api/site-feedback') {
    requests.push(route.request().postDataJSON());
    respond = (status, message, success = status < 400) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify({ success, message }),
    });
    return;
  }
  if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { success: true, data: [] } });
  return route.continue();
});
const dialog = page.getByRole('dialog', { name: '意见反馈', exact: true });
const open = () => page.getByRole('button', { name: '意见反馈', exact: true }).click();
async function submit() {
  respond = undefined;
  await dialog.getByRole('button', { name: /^(发送反馈|重试提交)$/ }).click();
  await page.waitForFunction(() => document.querySelector('form[aria-busy="true"]'));
  for (let i = 0; !respond && i < 80; i++) await page.waitForTimeout(50);
  assert.ok(respond, 'request reached controlled endpoint');
}
try {
  await page.goto(base);
  await open();
  await dialog.getByLabel('留言', { exact: true }).fill('希望提交反馈后能明确显示成功');
  await submit();
  assert.equal(await dialog.getByRole('button', { name: '正在提交…', exact: true }).isDisabled(), true);
  assert.equal(requests.length, 1);
  await dialog.getByRole('button', { name: '收起', exact: true }).click();
  assert.equal(await dialog.isVisible(), false);
  await page.getByText('反馈正在提交…', { exact: true }).waitFor();
  await respond(201, '已收到你的反馈，谢谢！');
  await page.getByRole('status').filter({ hasText: /^反馈已提交$/ }).waitFor();
  assert.equal(await dialog.isVisible(), false, 'completion must not reopen the dialog');
  await page.screenshot({ path: `${output}/background-success.png` });
  await page.getByRole('button', { name: '查看', exact: true }).click();
  await dialog.getByRole('heading', { name: '反馈已提交', exact: true }).waitFor();
  assert.equal(await dialog.locator('textarea').count(), 0);
  assert.equal(await dialog.getByRole('heading', { name: '反馈已提交', exact: true }).evaluate(el => el === document.activeElement), true);
  await page.screenshot({ path: `${output}/success-desktop.png` });
  await dialog.screenshot({ path: `${output}/success-dialog.png` });
  await dialog.getByRole('button', { name: '完成', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: '意见反馈', exact: true }).evaluate(el => el === document.activeElement), true);
  await open();
  assert.equal(await dialog.getByLabel('留言', { exact: true }).inputValue(), '');
  await dialog.getByLabel('留言', { exact: true }).fill('保留这条失败反馈和截图');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'test.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY9sAAAAASUVORK5CYII=', 'base64') });
  await submit();
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(), false);
  await respond(503, '反馈暂时无法保存，请稍后重试');
  await page.getByRole('alert').filter({ hasText: /^反馈暂时无法保存，请稍后重试$/ }).waitFor();
  await page.getByRole('button', { name: '查看并重试', exact: true }).click();
  assert.equal(await dialog.getByLabel('留言', { exact: true }).inputValue(), '保留这条失败反馈和截图');
  assert.equal(await dialog.getByText('test.png', { exact: true }).isVisible(), true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${output}/failure-mobile.png` });
  await submit();
  assert.deepEqual(requests[2], requests[1], 'retry must keep submission ID and attachment');
  await dialog.evaluate(el => el.querySelector('form').requestSubmit());
  assert.equal(requests.length, 3, 'rapid duplicate submits must not start another request');
  await page.getByText('提交时间较长，你可以收起窗口继续浏览。', { exact: true }).waitFor();
  await page.screenshot({ path: `${output}/pending-mobile.png` });
  await respond(200, '已收到你的反馈，谢谢！');
  await dialog.getByRole('heading', { name: '反馈已提交', exact: true }).waitFor();
  await page.screenshot({ path: `${output}/success-mobile.png` });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await dialog.getByRole('button', { name: '完成', exact: true }).click();
  // Exercise an ambiguous timeout without waiting 45 seconds in each regression run.
  await open();
  await dialog.getByLabel('留言', { exact: true }).fill('超时后仍可安全重试');
  await page.evaluate(() => {
    const timeout = AbortSignal.timeout;
    AbortSignal.timeout = ms => timeout(ms === 45_000 ? 500 : ms);
  });
  await submit();
  await dialog.getByRole('alert').filter({ hasText: '暂未确认提交结果' }).waitFor();
  assert.equal(await dialog.getByLabel('留言', { exact: true }).inputValue(), '超时后仍可安全重试');
  await submit();
  assert.deepEqual(requests[4], requests[3], 'timeout retry must keep the same submission ID');
  await respond(200, '已收到你的反馈，谢谢！');
  await dialog.getByRole('heading', { name: '反馈已提交', exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS: submit, collapse, background success/failure, success focus, done, fresh form, preserved attachment, idempotent retry, duplicate prevention, slow feedback, mobile layout, ambiguous timeout recovery');
} finally {
  await browser.close();
}
