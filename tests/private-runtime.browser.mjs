import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Test a freshly built server on an unused port, never the developer's running instance.
const probe = createServer();
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['dist/server/entry.mjs'], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), OAUTH_REDIRECT_BASE: base },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let browser;
const watchdog = setTimeout(() => { server.kill(); console.error('Browser suite exceeded 60 seconds'); process.exit(1); }, 60_000);
try {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Test server did not start')), 20_000);
    server.once('error', reject);
    server.once('exit', (code) => { clearTimeout(timeout); reject(new Error(`Test server exited: ${code}`)); });
    const started = (chunk) => {
      if (chunk.toString().includes('Server listening')) { clearTimeout(timeout); resolve(); }
    };
    server.stdout.on('data', started);
    server.stderr.on('data', started);
  });
  browser = await chromium.launch({ headless: true });
  console.log('Test server and Chromium ready');
  const errors = [];
  const anonymous = await browser.newPage();
  anonymous.setDefaultTimeout(15_000);
  anonymous.on('pageerror', (error) => errors.push(error.message));
  await anonymous.route('https://analytics.potiondex.com/**', (route) => route.abort());
  for (const width of [1440, 390, 320]) {
    await anonymous.setViewportSize({ width, height: 900 });
    const home = await anonymous.goto(base);
    assert.match(home.headers()['cache-control'], /no-cache/);
    const feature = anonymous.locator('#linear-notion-feature');
    assert(await feature.isVisible());
    assert.equal(await anonymous.locator('main > section').first().getAttribute('id'), 'linear-notion-feature');
    assert.equal(await feature.locator('h2').textContent(), 'Linear → Notion');
    assert(await anonymous.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Linear → Notion 🧺', exact: true }).isVisible());
    const heading = await feature.locator('h2').boundingBox();
    assert(heading.y < 900, `Linear → Notion heading must be discoverable without scrolling at ${width}px`);
    const card = anonymous.locator('#potion-linear-notion-inbox');
    assert.equal(await card.locator('h3').textContent(), 'Linear → Notion');
    assert.match(await card.textContent(), /Loose Ends → Little Wins/);
    assert(await anonymous.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await anonymous.getByRole('button', { name: 'Weekend Play', exact: true }).click();
    assert(await card.isHidden());
    assert(await feature.isVisible()); // Featured entry is never lost behind a gallery filter.
    await anonymous.getByRole('button', { name: 'All rituals', exact: true }).click();
    assert(await card.isVisible());
    await anonymous.evaluate(() => window.scrollTo(0, 0));
    if (width === 390) await anonymous.screenshot({ path: join(tmpdir(), 'potiondex-homepage-mobile.png'), fullPage: true });
  }
  await anonymous.locator('#linear-notion-feature').getByRole('link', { name: 'Preview my Linear issues →', exact: true }).click();
  await anonymous.waitForURL(`${base}/private/linear-notion`);
  const noScript = await browser.newContext({ javaScriptEnabled: false });
  const staticHome = await noScript.newPage();
  await staticHome.goto(base);
  assert(await staticHome.locator('#linear-notion-feature').isVisible());
  assert.equal(await staticHome.locator('#potion-linear-notion-inbox h3').textContent(), 'Linear → Notion');
  await noScript.close();
  console.log('PASS homepage: prominent Linear → Notion feature, mobile navigation, gallery heading, filters, no-JavaScript discovery, links, and cache revalidation');
  await anonymous.goto(`${base}/private/linear-notion`);
  console.log('Private page loaded');
  await anonymous.waitForFunction(() => document.querySelector('#linear-status')?.textContent !== 'Checking…');
  console.log('Disconnected status loaded');
  assert(await anonymous.locator('#run-sync').isDisabled());
  assert(await anonymous.locator('#preview-brew').isDisabled());
  assert(await anonymous.locator('#destination-page').isDisabled());
  const [cleared] = await Promise.all([
    anonymous.waitForResponse('**/api/private/disconnect'),
    anonymous.locator('#disconnect-private').click(),
  ]);
  console.log(`Disconnect response: ${cleared.status()}`);
  assert.equal(cleared.status(), 200);
  await anonymous.getByRole('button', { name: 'Session cleared', exact: true }).waitFor();
  const status = await anonymous.request.get(`${base}/api/private/status`);
  console.log('Anonymous API status loaded');
  assert.match(status.headers()['cache-control'], /no-store/);
  assert.equal((await status.json()).destination, null);
  assert.equal((await anonymous.request.get(`${base}/api/private/destinations`)).status(), 401);
  await anonymous.goto(`${base}/recipes/linear-notion-inbox`);
  assert.equal(await anonymous.locator('h1').textContent(), 'Loose Ends → Little Wins');
  assert.equal(await anonymous.locator('#taste-section').count(), 0);
  await anonymous.locator('#open-equip').click();
  await anonymous.getByRole('button', { name: 'PotionDex Runtime preview', exact: true }).click();
  await anonymous.getByText('Bring your little wins home', { exact: true }).waitFor();
  console.log('PASS actual server: disconnected state, disabled run, clear session, private API guards');

  const diagnosticContext = await browser.newContext();
  const diagnosticPage = await diagnosticContext.newPage();
  diagnosticPage.setDefaultTimeout(15_000);
  diagnosticPage.on('pageerror', (error) => errors.push(error.message));
  await diagnosticContext.route('**/api/private/status', (route) => route.fulfill({ json: {
    connected: { linear: true, notion: false }, configured: { linear: true, notion: true }, destination: null, running: false,
  } }));
  for (const [error, statusCode, reference, detail] of [
    ['oauth_invalid_client', '401', 'notion/invalid_client/HTTP-401', 'NOTION_CLIENT_ID and NOTION_CLIENT_SECRET'],
    ['oauth_invalid_grant', '400', 'notion/invalid_grant/HTTP-400', 'expired, already been used, or been issued for a different redirect URI'],
    ['Notion token exchange failed: 400', '400', 'notion/exchange_failed/HTTP-400', 'did not complete the secure sign-in exchange'],
  ]) {
    const params = new URLSearchParams({ error, provider: 'notion', status: statusCode });
    await diagnosticPage.goto(`${base}/private/linear-notion?${params}`);
    await diagnosticPage.waitForFunction(() => document.querySelector('#linear-status')?.textContent === 'Ready to brew');
    assert.equal(await diagnosticPage.locator('#oauth-error-title').textContent(), 'Notion isn’t connected yet');
    assert.equal(await diagnosticPage.locator('#oauth-error-reference').textContent(), reference);
    assert((await diagnosticPage.locator('#oauth-error').textContent()).includes(detail));
    assert.equal(await diagnosticPage.locator('#connect-linear').textContent(), 'Reconnect Linear');
    assert.equal(await diagnosticPage.locator('#connect-notion').textContent(), 'Connect Notion');
    assert(await diagnosticPage.locator('#preview-brew').isDisabled());
  }
  await diagnosticContext.close();
  console.log('PASS OAuth diagnostics: rejected credentials/codes and legacy failures are visible while the existing Linear connection stays ready');

  // Provider APIs are mocked per independent browser context. API isolation itself is
  // tested separately in private-runtime.test.ts using real session handlers.
  const fixtures = [];
  for (const name of ['Alice', 'Bob', 'Casey']) {
    const context = await browser.newContext();
    context.setDefaultTimeout(15_000);
    const id = name === 'Alice' ? 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa' : 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
    let destination = null;
    let connected = true;
    let runCount = 0;
    let previewCount = 0;
    let mode = 'normal';
    await context.route('**/api/private/**', async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      let data;
      if (path.endsWith('/status')) data = { connected: { linear: connected, notion: connected }, configured: { linear: true, notion: true }, destination, running: false };
      else if (path.endsWith('/destinations') && req.method() === 'GET') data = { destinations: [{ id, title: `${name} inbox` }], nextCursor: null };
      else if (path.endsWith('/destinations')) {
        assert.equal(req.postDataJSON().pageId, id);
        destination = { id, title: `${name} inbox` };
        data = { destination };
      } else if (path.endsWith('/preview')) {
        assert.equal(req.postDataJSON().destinationId, id);
        if (mode === 'error') { await route.fulfill({ status: 502, json: { error: 'Check the pages shared with Notion, then peek again. No pages were created.' } }); return; }
        previewCount++;
        data = { plan: { id: `${name}-preview-${previewCount}`, expiresAt: (await req.frame().evaluate(() => Date.now())) + 300_000, destination, issues: mode === 'empty' ? [] : [
          { id: 'fresh-issue', identifier: 'ABC-1', title: `${name} <draft> task`, url: 'https://linear.app/issue/1', status: 'In progress', action: mode === 'all-skips' ? 'skip' : 'create', ...(mode === 'all-skips' ? { existingPage: { id: 'dddddddd-dddd-4ddd-dddd-dddddddddddd', title: `${name} <draft> task`, url: 'https://www.notion.so/dddddddddddd4ddddddddddddddddddd' } } : {}) },
          { id: 'old-issue', identifier: 'ABC-2', title: 'Already imported issue', url: 'https://linear.app/issue/2', status: 'Done', action: 'skip', existingPage: { id: 'cccccccc-cccc-4ccc-cccc-cccccccccccc', title: `${name} existing ABC-2`, url: 'https://www.notion.so/cccccccccccc4ccccccccccccccccccc' } },
        ] } };
      } else if (path.endsWith('/sync')) {
        assert.equal(req.postDataJSON().destinationId, id);
        assert.equal(req.postDataJSON().previewId, `${name}-preview-${previewCount}`);
        runCount++;
        data = mode === 'empty' ? { issueCount: 0, createdCount: 0, skippedCount: 0 } : {
          issueCount: 2, createdCount: 1, skippedCount: 1,
          created: [{ id: 'fresh-issue', title: `${name} <draft> task`, notionPageId: 'dddddddd-dddd-4ddd-dddd-dddddddddddd', url: 'https://www.notion.so/dddddddddddd4ddddddddddddddddddd' }],
          skipped: [{ id: 'old-issue', identifier: 'ABC-2', page: { id: 'cccccccc-cccc-4ccc-cccc-cccccccccccc', title: `${name} existing ABC-2`, url: 'https://www.notion.so/cccccccccccc4ccccccccccccccccccc' } }],
        };
        if (mode === 'all-skips') data = { ...data, createdCount: 0, skippedCount: 2, created: [], skipped: [
          { id: 'fresh-issue', identifier: 'ABC-1', page: { id: 'dddddddd-dddd-4ddd-dddd-dddddddddddd', title: `${name} <draft> task`, url: 'https://www.notion.so/dddddddddddd4ddddddddddddddddddd' } }, ...data.skipped,
        ] };
        data.connectionsRetained = true;
        data.sessionExpiresAt = (await req.frame().evaluate(() => Date.now())) + 1_200_000;
        if (mode === 'partial') {
          await route.fulfill({ status: 502, json: { ...data, error: 'The brew stopped. Check Notion before reconnecting.', skippedCount: 0, skipped: [], partial: true } });
          return;
        }
      } else if (path.endsWith('/disconnect')) {
        connected = false;
        destination = null;
        data = { ok: true };
      } else throw new Error(`Unexpected browser request ${path}`);
      await route.fulfill({ json: data });
    });
    const page = await context.newPage();
    await page.clock.install({ time: new Date() });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${base}/private/linear-notion`);
    await page.locator('#destination-page option', { hasText: `${name} inbox` }).waitFor({ state: 'attached' });
    assert(!(await page.locator('#destination-page').textContent()).includes(name === 'Alice' ? 'Bob' : 'Alice'));
    assert(await page.locator('#run-sync').isDisabled());
    await page.selectOption('#destination-page', id);
    await page.getByText(`Pages will be created inside “${name} inbox”.`, { exact: true }).waitFor();
    assert(await page.locator('#run-sync').isDisabled());
    assert(await page.locator('#confirm-sync').isDisabled());
    await page.locator('#preview-brew').click();
    await page.getByText(`${name} <draft> task`, { exact: true }).waitFor();
    assert.equal(await page.locator('#preview-issues li').count(), 2);
    assert.equal(await page.locator('#preview-issues draft').count(), 0);
    assert.match(await page.locator('#preview-summary').textContent(), /1 to create · 1 already tucked away/);
    const matchLink = page.locator('#preview-issues').getByRole('link', { name: `Open matched page: ${name} existing ABC-2`, exact: true });
    assert(await matchLink.isVisible());
    assert.equal(await matchLink.getAttribute('href'), 'https://www.notion.so/cccccccccccc4ccccccccccccccccccc');
    assert(await page.locator('#run-sync').isDisabled());
    await page.locator('#confirm-sync').check();
    assert(await page.locator('#run-sync').isEnabled());
    assert.match(await page.locator('#run-sync').textContent(), new RegExp(name));
    // Pinning may store only the public shortcut, never issue or destination data.
    await page.locator('#pin-brew').click();
    const stored = await page.evaluate(() => ({ ...localStorage }));
    assert.deepEqual(JSON.parse(stored['potiondex-belt']), ['linear-notion-inbox']);
    assert.equal(Object.keys(stored).length, 1);
    fixtures.push({ page, getRuns: () => runCount, getPreviews: () => previewCount, setMode: (next) => { mode = next; } });
  }
  await fixtures[0].page.locator('#run-sync').click();
  await fixtures[0].page.getByText('Your loose ends have landed.', { exact: true }).waitFor();
  assert.match(await fixtures[0].page.locator('#result-detail').textContent(), /1 page created · 1 already tucked away · 2 issues reviewed/);
  assert.equal(await fixtures[0].page.locator('#result-page-evidence a').count(), 3);
  assert(await fixtures[0].page.locator('#result-pages').getByRole('link', { name: 'ABC-2 · Open matched page: Alice existing ABC-2', exact: true }).isVisible());
  await fixtures[0].page.waitForFunction(() => !document.querySelector('#preview-brew').disabled);
  assert.equal(await fixtures[0].page.locator('#linear-status').textContent(), 'Ready to brew');
  assert.equal(await fixtures[0].page.locator('#notion-status').textContent(), 'Ready to brew');
  assert.equal(await fixtures[0].page.locator('#destination-page').inputValue(), 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa');
  assert(await fixtures[0].page.locator('#run-sync').isDisabled());
  assert.match(await fixtures[0].page.locator('#result-detail').textContent(), /Connections stay ready for twenty minutes/);
  fixtures[0].setMode('all-skips');
  await fixtures[0].page.locator('#preview-brew').click();
  await fixtures[0].page.waitForFunction(() => !document.querySelector('#confirm-sync').disabled);
  assert(!(await fixtures[0].page.locator('#confirm-sync').isChecked()));
  await fixtures[0].page.locator('#confirm-sync').check();
  await fixtures[0].page.locator('#run-sync').click();
  await fixtures[0].page.getByRole('heading', { name: 'No new pages: existing imports matched.', exact: true }).waitFor();
  await fixtures[0].page.waitForFunction(() => !document.querySelector('#preview-brew').disabled);
  assert.equal(fixtures[0].getRuns(), 2);
  assert.equal(await fixtures[0].page.locator('#linear-status').textContent(), 'Ready to brew');
  await fixtures[0].page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  assert.equal(await fixtures[0].page.locator('#result-page-evidence a').count(), 0);
  assert.equal(fixtures[0].getRuns(), 2);
  assert.equal(fixtures[1].getRuns(), 0);
  assert(await fixtures[1].page.locator('#run-sync').isEnabled());
  assert.match(await fixtures[1].page.locator('#destination-status').textContent(), /Bob inbox/);
  fixtures[2].setMode('partial');
  const casey = fixtures[2].page;
  await casey.locator('#run-sync').click();
  await casey.getByRole('heading', { name: 'A little pause in the potion.', exact: true }).waitFor();
  await casey.waitForFunction(() => document.querySelector('#result-pages')?.children.length === 1);
  assert.match(await casey.locator('#result-detail').textContent(), /Confirmed: 1 created · 0 skipped/);
  assert(await casey.locator('#result-pages').getByRole('link', { name: 'Created: Casey <draft> task', exact: true }).isVisible());
  assert.equal(await casey.locator('#result-page-evidence a').count(), 2);
  await casey.waitForFunction(() => !document.querySelector('#preview-brew').disabled);
  assert.equal(await casey.locator('#notion-status').textContent(), 'Ready to brew');
  await casey.locator('#disconnect-private').click();
  await casey.getByRole('button', { name: 'Session cleared', exact: true }).waitFor();
  assert.equal(await casey.locator('#result-page-evidence a').count(), 0);
  // A refresh of the snapshot, a destination change, and expiry all require renewed consent.
  const bob = fixtures[1].page;
  await bob.locator('#preview-brew').click();
  await bob.waitForFunction(() => !document.querySelector('#confirm-sync').disabled);
  assert(!(await bob.locator('#confirm-sync').isChecked()));
  assert(await bob.locator('#run-sync').isDisabled());
  await bob.locator('#confirm-sync').check();
  await bob.selectOption('#destination-page', '');
  assert(await bob.locator('#run-sync').isDisabled());
  await bob.getByText('A new home means a fresh preview.', { exact: false }).waitFor();
  await bob.selectOption('#destination-page', 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb');
  await bob.getByText('Pages will be created inside “Bob inbox”.', { exact: true }).waitFor();
  await bob.locator('#preview-brew').click();
  await bob.waitForFunction(() => !document.querySelector('#confirm-sync').disabled);
  await bob.locator('#confirm-sync').check();
  await bob.clock.fastForward(300_001);
  assert(await bob.locator('#run-sync').isDisabled());
  assert(await bob.locator('#brew-preview').isHidden());
  assert.match(await bob.locator('#preview-status').textContent(), /preview has cooled/);
  assert.equal(fixtures[1].getRuns(), 0);
  assert.equal(fixtures[1].getPreviews(), 3);
  await bob.setViewportSize({ width: 390, height: 844 });
  assert(await bob.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  fixtures[1].setMode('error');
  await bob.locator('#preview-brew').click();
  await bob.getByText('Check the pages shared with Notion, then peek again. No pages were created.', { exact: true }).waitFor();
  assert(await bob.locator('#run-sync').isDisabled());
  assert(await bob.locator('#brew-preview').isHidden());
  fixtures[1].setMode('empty');
  await bob.locator('#preview-brew').click();
  await bob.getByText(/No loose ends in this batch\. Linear returned no recent issues/).waitFor();
  assert.equal(await bob.locator('#preview-issues li').count(), 0);
  assert.equal(await bob.locator('#result-page-evidence a').count(), 0);
  await bob.locator('#confirm-sync').check();
  assert.equal(await bob.locator('#run-sync').textContent(), 'Finish this tidy-up · no new pages');
  await bob.screenshot({ path: join(tmpdir(), 'potiondex-brew-mobile.png'), fullPage: true });
  await bob.locator('#run-sync').click();
  await bob.getByRole('heading', { name: 'No loose ends in this batch.', exact: true }).waitFor();
  assert.match(await bob.locator('#result-detail').textContent(), /0 pages created · 0 already tucked away · 0 issues reviewed/);
  await bob.locator('#disconnect-private').click();
  await bob.getByRole('button', { name: 'Session cleared', exact: true }).waitFor();
  assert.equal(await bob.locator('#preview-issues li').count(), 0);
  assert.equal(await bob.locator('#result-page-evidence a').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS mocked-provider browser flow: isolated accounts, real preview states, exact approval, safe text, expiry, consent invalidation, private-data-free Belt, mobile layout, and cleanup');
} finally {
  clearTimeout(watchdog);
  await browser?.close();
  server.kill();
}