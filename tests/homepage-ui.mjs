// Local-only UI regression. API fixtures cover layout; they do not exercise model extraction.
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node tests/homepage-ui.mjs
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.FEEDBACK_UAT_URL || 'http://127.0.0.1:3159';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'Local UAT only');
const output = process.env.FEEDBACK_UAT_OUTPUT || '/tmp/feedback-submit-uat';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
const page = await browser.newPage({ userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36 LocalUAT', reducedMotion: 'reduce' });
page.setDefaultTimeout(8000);
await page.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin !== new URL(base).origin) return route.abort();
  if (url.pathname === '/api/trending') return route.fulfill({ json: { success: true, data: Array.from({ length: 12 }, (_, i) => ({
    path: `本地展示词${i + 1}`, source: url.searchParams.get('source') === 'social' ? 'weibo' : 'local', fetchedAt: '2026-12-04T02:09:00Z',
  })) } });
  if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { success: true, data: [] } });
  return route.continue();
});
try {
  for (const width of [858, 390]) {
    await page.setViewportSize({ width, height: 855 });
    await page.goto(base);
    await page.getByText('来自微博、B 站和抖音，约每半小时更新', { exact: true }).waitFor();
    for (const title of ['本站热词', '社会热词']) {
      const section = page.getByRole('region', { name: title, exact: true });
      const more = section.getByRole('button', { name: /查看更多/ });
      await more.click();
      const collapse = section.getByRole('button', { name: '收起', exact: true });
      assert.equal(await section.getByRole('link').count(), 12);
      const buttonBox = await collapse.boundingBox();
      const lastRowBox = await section.getByRole('link').last().boundingBox();
      assert.ok(buttonBox.y >= lastRowBox.y + lastRowBox.height - 1, 'Collapse follows all rows');
      await collapse.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${output}/hotwords-${title}-${width}.png` });
      const controlledId = await collapse.getAttribute('aria-controls');
      await collapse.click();
      await page.waitForFunction(id => {
        const button = document.querySelector(`[aria-controls="${id}"]`);
        const box = button.getBoundingClientRect();
        return button.getAttribute('aria-expanded') === 'false' && box.top >= 56 && box.bottom <= innerHeight;
      }, controlledId);
      assert.equal(await section.getByRole('link').count(), 5);
      assert.equal(await more.evaluate(el => el === document.activeElement), true);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  for (const width of [858, 390, 320]) {
    await page.setViewportSize({ width, height: 855 });
    const footer = page.getByRole('contentinfo');
    await footer.scrollIntoViewIfNeeded();
    await footer.getByText('由 JiaHim 创作', { exact: true }).waitFor();
    const link = footer.getByRole('link', { name: '去我的主页看看', exact: true });
    assert.equal(await link.getAttribute('href'), 'https://jiahim.com');
    assert.equal(await link.getAttribute('target'), '_blank');
    assert.equal(await footer.getByRole('navigation', { name: '友情链接' }).count(), 0);
    await link.focus();
    assert.equal(await link.evaluate(el => el === document.activeElement), true);
    assert.equal(await footer.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true);
    assert.ok((await link.boundingBox()).height >= 44);
    await footer.screenshot({ path: `${output}/footer-${width}.png` });
  }
  console.log('PASS: both hotword lists, bottom collapse position, collapse visibility/focus, preserved update copy, signature, canonical URL, desktop/mobile footer');
} finally {
  await browser.close();
}
