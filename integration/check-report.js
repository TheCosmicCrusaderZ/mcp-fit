import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Optional UI smoke test for a Playwright release comparison with a rename hint.
const browser = await chromium.launch({ channel: process.argv[3] || 'chrome', headless: true });
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, offline: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (!r.url().startsWith('file:')) errors.push(r.url()); });
    await page.goto(pathToFileURL(process.argv[2]).href);
    const path = join(tmpdir(), `mcp-fit-report-${width}.png`);
    await page.screenshot({ path });
    console.log(path);
    const search = page.getByRole('searchbox');
    await search.fill('A copy passed');
    assert.equal(await page.locator('article:visible').count(), 1);
    await page.locator('article:visible button').click();
    await page.getByRole('button', { name: /Copied|Selected/ }).first().waitFor({ timeout: 3000 });
    await search.fill('browser_fill_form');
    await page.getByRole('combobox').selectOption({ label: 'Schema' });
    await page.locator('summary:visible').first().click();
    assert.match(await page.locator('pre:visible').first().innerText(), /target/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await search.fill('no-search-result-42');
    assert.ok(await page.locator('#empty').isVisible());
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally { await browser.close(); }
