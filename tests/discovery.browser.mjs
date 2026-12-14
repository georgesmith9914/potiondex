import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { chromium } from 'playwright';

const probe = createServer();
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port), OAUTH_REDIRECT_BASE: base };
for (const name of Object.keys(env)) if (/(?:SECRET|TOKEN|CLIENT_ID)$/.test(name)) delete env[name];
const server = spawn(process.execPath, ['dist/server/entry.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
const watchdog = setTimeout(() => { server.kill(); console.error('Discovery browser suite exceeded 90 seconds'); process.exit(1); }, 90_000);
let browser;
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server did not start')), 20_000);
    server.once('error', reject);
    server.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Server exited ${code}`)); });
    const ready = (chunk) => { if (chunk.toString().includes('Server listening')) { clearTimeout(timer); resolve(); } };
    server.stdout.on('data', ready);
    server.stderr.on('data', ready);
  });
  browser = await chromium.launch({ headless: true });
  const errors = [];
  const newContext = async (options = {}) => {
    const context = await browser.newContext(options);
    context.setDefaultTimeout(10_000);
    context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
    await context.route('**/*', (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    return context;
  };
  const context = await newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 900 } });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.copiedStarter = text; } } });
  });
  const page = await context.newPage();
  await page.goto(base);
  await page.locator('#discovery-controls').waitFor({ state: 'visible' });
  const total = await page.locator('.potion-card').count();
  assert(total >= 16);
  assert.equal(await page.locator('.potion-card:visible').count(), total);
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), 'auto');
  assert.match(await page.locator('#potion-belt').textContent(), /pockets are ready/);
  assert.deepEqual(await page.evaluate(() => ({ ...localStorage })), {});

  await page.selectOption('#potion-goal', 'email-tasks');
  assert.equal(await page.locator('.potion-card:visible').count(), 3);
  await page.locator('#potion-search').fill('Asana');
  assert.equal(await page.locator('.potion-card:visible').count(), 1);
  assert(await page.locator('#potion-gmail-asana-tasks').isVisible());
  await page.selectOption('#potion-runtime', 'hosted');
  await page.getByRole('button', { name: 'Weekend Play', exact: true }).click();
  assert(await page.locator('#gallery-empty').isVisible());
  assert.equal(await page.getByRole('button', { name: 'Weekend Play', exact: true }).getAttribute('aria-pressed'), 'true');
  assert(await page.locator('#linear-notion-feature').isVisible());
  await page.getByRole('button', { name: 'Show all Potions', exact: true }).click();
  assert.equal(await page.locator('.potion-card:visible').count(), total);
  assert.equal(await page.locator('#potion-search').evaluate((element) => element === document.activeElement), true);
  await page.selectOption('#potion-goal', 'personal');
  await page.selectOption('#potion-runtime', 'hosted');
  assert(await page.locator('#gallery-empty').isVisible());
  await page.selectOption('#potion-runtime', 'native');
  assert((await page.locator('.potion-card:visible').count()) > 0);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await page.locator('#potion-search').fill('<img src=x onerror=alert(1)>');
  assert(await page.locator('#gallery-empty').isVisible());
  assert.equal(await page.locator('#gallery-empty img').count(), 0);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();

  const target = page.locator('#potion-gmail-asana-tasks .pin-button');
  await target.click();
  assert.equal(await target.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#belt-count').textContent(), '1 of 5 pinned');
  assert.equal(await page.locator('#potion-belt h3').textContent(), 'Starred → Started · Asana');
  assert.equal(await page.locator('#potion-belt a').getAttribute('href'), '/private/brew/gmail-asana-tasks');
  assert.deepEqual(await page.evaluate(() => ({ ...localStorage })), { 'potiondex-belt': '["gmail-asana-tasks"]' });
  await page.locator('#potion-belt .copy-prompt').click();
  await page.waitForFunction(() => document.querySelector('#belt-feedback').textContent.includes('Starter copied'));
  assert.match(await page.evaluate(() => window.copiedStarter), /Asana/);
  assert.match(await page.locator('#brewing-badge').textContent(), /^1 prompt-copy day/);
  const activity = await page.evaluate(() => JSON.parse(localStorage.getItem('potiondex-activity')));
  assert.equal(activity.kind, 'prompt-copy');
  assert.equal(activity.dates.length, 1);
  await page.locator('#potion-belt .copy-prompt').click();
  await page.waitForFunction(() => !document.querySelector('#potion-belt .copy-prompt').disabled);
  assert.match(await page.locator('#brewing-badge').textContent(), /^1 prompt-copy day/);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } }));
  await page.locator('#potion-belt .copy-prompt').click();
  await page.locator('#prompt-fallback-panel').waitFor({ state: 'visible' });
  assert.match(await page.locator('#prompt-fallback').inputValue(), /Asana/);
  assert(await page.locator('#prompt-fallback').evaluate((element) => element === document.activeElement));

  for (const id of ['gmail-linear-tasks', 'gmail-monday-items', 'slack-asana-intake', 'pocket-dungeon-master']) {
    await page.locator(`#potion-${id} .pin-button`).click();
  }
  await page.locator('#potion-slack-monday-intake .pin-button').click();
  assert.match(await page.locator('#belt-feedback').textContent(), /Five favorites/);
  assert.equal(await page.locator('#potion-belt h3').count(), 5);
  assert(await page.locator('#potion-belt a[href="/recipes/pocket-dungeon-master"]').isVisible());
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#belt-count').textContent === '5 of 5 pinned');
  const other = await context.newPage();
  await other.goto(base);
  await other.locator('#potion-belt .unpin').first().click();
  await page.waitForFunction(() => document.querySelector('#belt-count').textContent === '4 of 5 pinned');
  // The privacy control clears only PotionDex's public preferences, never unrelated app data.
  await other.evaluate(() => { localStorage.setItem('unrelated-app', 'keep'); localStorage.setItem('potiondex-equipped-example', 'true'); });
  await other.goto(`${base}/privacy`);
  await other.locator('#clear-local-data').click();
  await page.waitForFunction(() => document.querySelector('#belt-count').textContent === '0 of 5 pinned');
  assert.deepEqual(await other.evaluate(() => ({ ...localStorage })), { 'unrelated-app': 'keep' });
  assert.equal(await page.locator('#prompt-fallback').inputValue(), '');

  for (const [belt, activity] of [['not JSON', 'false'], ['{"bad":true}', '{"dates":["2026-12-13"]}'], ['[null,1,"<script>","gmail-asana-tasks","gmail-asana-tasks"]', '{"kind":"prompt-copy","dates":"bad"}']]) {
    await page.evaluate(({ belt, activity }) => { localStorage.setItem('potiondex-belt', belt); localStorage.setItem('potiondex-activity', activity); }, { belt, activity });
    await page.reload();
    await page.locator('#discovery-controls').waitFor({ state: 'visible' });
    assert((await page.locator('#potion-belt h3').count()) <= 1);
    assert.match(await page.locator('#brewing-badge').textContent(), /^0 prompt-copy days/);
    assert.equal(await page.locator('#potion-belt script').count(), 0);
  }
  // Recipe pins/copies use the same validated representation, not the old mixed streak data.
  await other.goto(`${base}/recipes/gmail-asana-tasks`);
  await other.evaluate(() => {
    localStorage.setItem('potiondex-belt', '{"corrupt":true}');
    localStorage.setItem('potiondex-equipped-gmail-asana-tasks', 'null');
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    localStorage.setItem('potiondex-activity', JSON.stringify({ kind: 'prompt-copy', dates: [yesterday] }));
  });
  await other.reload();
  await other.locator('#pin-recipe').click();
  assert.equal(await other.locator('#pin-recipe').getAttribute('aria-pressed'), 'true');
  assert.equal((await other.evaluate(() => JSON.parse(localStorage.getItem('potiondex-activity')))).dates.length, 1);
  await other.locator('#copy-starter').click();
  await other.waitForFunction(() => document.querySelector('#shortcut-status').textContent.startsWith('Starter copied'));
  assert.equal((await other.evaluate(() => JSON.parse(localStorage.getItem('potiondex-activity')))).dates.length, 2);
  await other.goto(base);
  await other.waitForFunction(() => document.querySelector('#brewing-badge').textContent.startsWith('2 prompt-copy days'));
  assert.equal(await other.locator('#belt-count').textContent(), '1 of 5 pinned');
  const blocked = await newContext();
  await blocked.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });
  });
  const blockedPage = await blocked.newPage();
  await blockedPage.goto(base);
  await blockedPage.locator('#potion-gmail-asana-tasks .pin-button').click();
  assert.match(await blockedPage.locator('#belt-count').textContent(), /1 of 5/);
  assert(await blockedPage.locator('#storage-note').isVisible());
  await blockedPage.locator('#potion-belt .unpin').click();
  assert.match(await blockedPage.locator('#belt-count').textContent(), /0 of 5/);
  await blockedPage.goto(`${base}/recipes/gmail-asana-tasks`);
  await blockedPage.locator('#pin-recipe').click();
  assert.match(await blockedPage.locator('#shortcut-status').textContent(), /this visit only/);
  await blockedPage.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
  await blockedPage.locator('#copy-starter').click();
  await blockedPage.locator('#recipe-copy-fallback').waitFor({ state: 'visible' });
  assert.match(await blockedPage.locator('#recipe-copy-text').inputValue(), /Asana/);
  await blocked.close();
  // Editable Skill content must remain text on initial render and after rerenders.
  await other.goto(`${base}/remix?from=gmail-asana-tasks`);
  const remixSource = JSON.parse(await other.locator('#remix-source').textContent());
  const literalInstructions = '</textarea><img id="unexpected-skill-markup" src=x onerror="window.skillMarkupRan=true"><script>window.skillMarkupRan=true</script>';
  remixSource.skills[0].instructions = literalInstructions;
  await other.route('**/remix?from=gmail-asana-tasks', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/<script\b[^>]*id="remix-source"[^>]*>[\s\S]*?<\/script>/,
      () => `<script type="application/json" id="remix-source">${JSON.stringify(remixSource).replace(/</g, '\\u003c')}</script>`);
    await route.fulfill({ response, body });
  });
  await other.reload();
  assert.equal(await other.locator('.skill-instructions').first().inputValue(), literalInstructions);
  assert.equal(await other.locator('#unexpected-skill-markup').count(), 0);
  assert.equal(await other.evaluate(() => window.skillMarkupRan), undefined);
  const editedInstructions = `${literalInstructions}\nKeep this pending edit.`;
  await other.locator('.skill-instructions').first().fill(editedInstructions);
  const oldSkillCount = await other.locator('.skill-card').count();
  await other.locator('#add-skill').click();
  assert.equal(await other.locator('.skill-card').count(), oldSkillCount + 1);
  assert.equal(await other.locator('.skill-instructions').first().inputValue(), editedInstructions);
  await other.locator('.remove-skill').last().click();
  assert.equal(await other.locator('.skill-instructions').first().inputValue(), editedInstructions);
  assert.equal(await other.locator('#unexpected-skill-markup').count(), 0);
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `overflow at ${width}`);
    for (const path of ['privacy', 'terms', 'support']) {
      await page.goto(`${base}/${path}`);
      assert.equal(await page.locator('h1').count(), 1);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} overflow at ${width}`);
    }
    await page.goto(base);
  }
  await page.reload();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Skip to Potion shelf');
  const noJs = await newContext({ javaScriptEnabled: false });
  const staticPage = await noJs.newPage();
  await staticPage.goto(base);
  assert.equal(await staticPage.locator('.potion-card:visible').count(), total);
  assert(await staticPage.locator('#discovery-controls').isHidden());
  assert(await staticPage.locator('#potion-gmail-asana-tasks a[href="/private/brew/gmail-asana-tasks"]').isVisible());
  for (const path of ['privacy', 'terms', 'support']) {
    await staticPage.goto(`${base}/${path}`);
    assert(await staticPage.locator('h1').isVisible());
  }
  assert.deepEqual(errors, []);
  console.log('PASS discovery: combined filters, empty/reset states, literal text, validated/blocked storage, five pins, cross-tab clear, copy fallback, truthful copy days, focus, reduced motion, mobile and no-JS; information routes readable');
} finally {
  clearTimeout(watchdog);
  await browser?.close();
  server.kill();
}