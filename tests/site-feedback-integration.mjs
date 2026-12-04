// Local-only integration: start Next.js with FEEDBACK_MAIL_ENABLED=false and an isolated PostgreSQL database.
// Pass matching FEEDBACK_UAT_URL, POSTGRES_PRISMA_URL and PLAYWRIGHT_MODULE when needed.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.FEEDBACK_UAT_URL || 'http://127.0.0.1:3159';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname));
assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.POSTGRES_PRISMA_URL).hostname), 'Isolated local DB required');
const prisma = new PrismaClient();
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
const page = await browser.newPage({ userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36 LocalUAT' });
const bytes = await sharp({ create: { width: 96, height: 64, channels: 3, background: '#c76249' } }).png().toBuffer();
await page.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin !== new URL(base).origin) return route.abort();
  if (url.pathname.startsWith('/api/') && url.pathname !== '/api/site-feedback') return route.fulfill({ json: { success: true, data: [] } });
  return route.continue();
});
try {
  await page.goto(base);
  await page.getByRole('button', { name: '意见反馈', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '意见反馈', exact: true });
  const message = `本地保存验收 ${randomUUID()}`;
  await dialog.getByLabel('留言', { exact: true }).fill(message);
  await dialog.locator('input[type=file]').setInputFiles({ name: 'local-test.png', mimeType: 'image/png', buffer: bytes });
  const responsePromise = page.waitForResponse(response => response.url() === base + '/api/site-feedback');
  await dialog.getByRole('button', { name: '发送反馈', exact: true }).click();
  const response = await responsePromise;
  assert.equal(response.status(), 201);
  await dialog.getByRole('heading', { name: '反馈已提交', exact: true }).waitFor();
  const timing = response.headers()['server-timing'];
  for (const name of ['read', 'validate', 'save', 'total']) assert.match(timing, new RegExp(`${name};dur=\\d+\\.\\d`));
  const payload = response.request().postDataJSON();
  const visitorId = (await page.context().cookies()).find(cookie => cookie.name === 'aw-visitor').value;
  const visitorHash = createHash('sha256').update(visitorId).digest('hex');
  const record = await prisma.siteFeedback.findUniqueOrThrow({ where: { visitorHash_submissionId: { visitorHash, submissionId: payload.submissionId } } });
  assert.equal(record.message, message);
  assert.deepEqual(Buffer.from(record.screenshotBytes), bytes);
  assert.equal(record.mailStatus, 'disabled', 'Local mail must remain disabled');
  const retry = await page.request.post(base + '/api/site-feedback', { data: payload, headers: { origin: base } });
  assert.equal(retry.status(), 200);
  assert.equal(await prisma.siteFeedback.count({ where: { visitorHash } }), 1);
  const invalid = await page.request.post(base + '/api/site-feedback', { data: { ...payload, message: '' }, headers: { origin: base } });
  assert.equal(invalid.status(), 400);
  assert.match(invalid.headers()['server-timing'], /total;dur=/);
  await dialog.getByRole('button', { name: '完成', exact: true }).click();
  await page.reload();
  assert.equal(await prisma.siteFeedback.count({ where: { visitorHash } }), 1, 'Saved feedback persists after reload');
  console.log(JSON.stringify({ passed: true, checks: ['real homepage submission', 'saved text and screenshot', 'mail disabled', 'idempotent retry', 'validation error timing', 'persistence'], serverTiming: timing }, null, 2));
} finally {
  await browser.close();
  await prisma.$disconnect();
}
