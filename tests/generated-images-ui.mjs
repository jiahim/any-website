// Local product regression with controlled model/image responses; no live API or database.
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node tests/generated-images-ui.mjs
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.IMAGE_UAT_URL || 'http://127.0.0.1:3167';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'Local UAT only');
const output = process.env.IMAGE_UAT_OUTPUT || '/tmp/generated-images-uat';
await mkdir(output, { recursive: true });
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>电竞配图回归</title>
<style>body{margin:0;background:#fafafa;color:#171717;font:18px sans-serif}main{max-width:800px;margin:auto;padding:20px}img{display:block;max-width:100%;height:auto;margin:16px 0}a{color:inherit}</style></head>
<body><main><h1>电竞与设备</h1><p>图片失败时正文和链接依然可用。</p>
<img id="healthy" src="https://picsum.org/seed/computer/800/500" width="800" height="500" alt="电脑示意配图">
<img id="unmatched" src="https://picsum.org/1200/800?tag=esports" width="1200" height="800" alt="电竞示意配图">
<picture><source srcset="https://picsum.org/900/600?tag=esports"><img id="responsive" src="https://picsum.org/900/600?tag=esports" srcset="https://picsum.org/900/600?tag=esports 1x" width="900" height="600" alt="设备示意配图"></picture>
<img id="outage" src="https://picsum.org/600/400?tag=outage" width="600" height="400" alt="临时不可用的图片">
<img id="network" src="https://picsum.org/seed/network/720/480" width="720" height="480" alt="网络故障配图">
<a href="#more">继续阅读</a><h2 id="more">后续内容</h2></main></body></html>`;
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#28655d"/></svg>';
const event = value => `data: ${JSON.stringify(value)}\n\n`;
const split = html.indexOf('<picture>');
const streamServer = createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
  response.write(event({ choices: [{ delta: { content: html.slice(0, split) } }] }));
  setTimeout(() => response.end(event({ choices: [{ delta: { content: html.slice(split) } }] }) + event({ generation: { id: '12345678-1234-1234-1234-123456789abc', completed: true } })), 1000);
});
await new Promise(resolve => streamServer.listen(0, '127.0.0.1', resolve));
const streamUrl = `http://127.0.0.1:${streamServer.address().port}/stream`;
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
const context = await browser.newContext({ userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36 LocalUAT', viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', acceptDownloads: true });
context.setDefaultTimeout(8000);
let generations = 0;
const requests = [];
const errors = [];
context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
await context.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.hostname === 'picsum.org') {
    requests.push(url.href);
    if (url.pathname === '/seed/network/720/480') return route.abort('failed');
    const failed = url.searchParams.has('tag') || url.pathname.endsWith('/600/400');
    return route.fulfill({ status: failed ? 404 : 200, contentType: failed ? 'application/json' : 'image/svg+xml', body: failed ? '{"error":"No photos match these filters."}' : image });
  }
  if (url.origin !== new URL(base).origin) return route.abort();
  if (url.pathname === '/api/stream') {
    generations++;
    return route.continue({ url: streamUrl });
  }
  if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { success: true, data: [] } });
  return route.continue();
});
async function checkImages(frame) {
  await frame.locator('#unmatched').waitFor();
  assert.equal(await frame.getByRole('heading', { name: '电竞与设备', exact: true }).count(), 1);
  await frame.waitForFunction(() => ['healthy', 'unmatched', 'responsive', 'outage', 'network'].every(id => {
    const img = document.getElementById(id);
    return img?.complete && img.naturalWidth > 0;
  }));
  assert.match(await frame.locator('#unmatched').getAttribute('src'), /\/seed\/esports\/1200\/800$/);
  assert.match(await frame.locator('#outage').getAttribute('src'), /^data:image\/svg\+xml/);
  assert.equal(await frame.locator('#outage').getAttribute('alt'), '图片暂时无法加载');
  assert.equal(await frame.locator('#healthy').getAttribute('alt'), '电脑示意配图');
  assert.equal(await frame.locator('#network').getAttribute('src'), 'https://picsum.org/720/480');
  assert.equal(await frame.locator('#responsive').getAttribute('srcset'), null);
  assert.equal(await frame.locator('picture source').getAttribute('srcset'), null);
  await frame.getByRole('link', { name: '继续阅读' }).click();
  assert.equal(await frame.locator('#more').isVisible(), true);
}
try {
  const home = await context.newPage();
  await home.goto(base);
  await home.getByPlaceholder('今晚吃什么').fill('电竞配图回归');
  const popup = context.waitForEvent('page');
  await home.getByRole('button', { name: '探索', exact: true }).click();
  const page = await popup;
  await page.waitForLoadState();
  await page.locator('iframe').waitFor();
  const frame = await (await page.locator('iframe').elementHandle()).contentFrame();
  await checkImages(frame);
  await frame.evaluate(() => scrollTo(0, 0));
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: `${output}/desktop.png` });
  await frame.locator('#outage').screenshot({ path: `${output}/placeholder.png` });
  const outageRequests = requests.filter(url => url.includes('/600/400')).length;
  await page.waitForTimeout(500);
  assert.equal(requests.filter(url => url.includes('/600/400')).length, outageRequests, 'failed images cannot retry indefinitely');
  assert.equal(generations, 1);
  await page.reload();
  await page.locator('iframe').waitFor();
  const cachedFrame = await (await page.locator('iframe').elementHandle()).contentFrame();
  await checkImages(cachedFrame);
  assert.equal(generations, 1, 'cached HTML is recovered without another model call');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await cachedFrame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await cachedFrame.evaluate(() => scrollTo(0, 0));
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: `${output}/mobile.png` });
  const expand = page.getByRole('button', { name: /^生成完成，点击展开/ });
  if (await expand.isVisible()) await expand.click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /下载.*HTML/ }).click();
  const download = await downloadPromise;
  const exported = await readFile(await download.path(), 'utf8');
  const standalone = await context.newPage();
  await standalone.goto('about:blank');
  await standalone.setContent(exported);
  await checkImages(standalone);
  await standalone.screenshot({ path: `${output}/export.png` });
  assert.deepEqual(errors, []);
  console.log('PASS: homepage entry, progressive stream, missing tag recovery, healthy image unchanged, srcset/picture recovery, network failure, bounded outage fallback, cached HTML, mobile layout, downloaded HTML');
  console.log(JSON.stringify({ generations, imageRequests: requests.length, output }));
} finally {
  await browser.close();
  await new Promise(resolve => streamServer.close(resolve));
}
