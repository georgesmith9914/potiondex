import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

// No accounts, provider navigation, inherited operator credentials, or developer server.
const flows = [
  { id: 'slack-linear-intake', source: 'slack', destination: 'linear' },
  { id: 'github-slack-digest', source: 'github', destination: 'slack' },
  { id: 'calendar-notion-prep', source: 'calendar', destination: 'notion' },
  { id: 'gmail-notion-inbox', source: 'gmail', destination: 'notion', dateMode: 'none' },
  { id: 'hubspot-gmail-followup', source: 'hubspot', destination: 'gmail' },
  { id: 'gmail-linear-tasks', source: 'gmail', destination: 'linear', dateMode: 'none' },
  { id: 'gmail-asana-tasks', source: 'gmail', destination: 'asana', dateMode: 'none', icon: '🪷' },
  { id: 'gmail-monday-items', source: 'gmail', destination: 'monday', dateMode: 'none', icon: '📋' },
  { id: 'slack-asana-intake', source: 'slack', destination: 'asana', icon: '🪷' },
  { id: 'slack-monday-intake', source: 'slack', destination: 'monday', icon: '📋' },
];
const providerUrls = {
  slack: 'https://app.slack.com/client/T123/C123', linear: 'https://linear.app/team/TEST',
  github: 'https://github.com/example/repository', calendar: 'https://calendar.google.com/calendar/u/0/r',
  notion: 'https://www.notion.so/aaaaaaaaaaaa4aaaaaaaaaaaaaaaaaaa',
  gmail: 'https://mail.google.com/mail/u/0/#drafts', hubspot: 'https://app.hubspot.com/contacts/123/deals',
  asana: 'https://app.asana.com/0/30/list', monday: 'https://tenant.monday.com/boards/30',
};
const probe = createServer();
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port), OAUTH_REDIRECT_BASE: base };
for (const prefix of ['SLACK', 'LINEAR', 'NOTION', 'GITHUB_OAUTH', 'GOOGLE', 'HUBSPOT', 'ASANA', 'MONDAY']) {
  env[`${prefix}_CLIENT_ID`] = ''; env[`${prefix}_CLIENT_SECRET`] = '';
}
env.GITHUB_TOKEN = '';
const server = spawn(process.execPath, ['dist/server/entry.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
const failures = [];
const watchdog = setTimeout(() => { server.kill(); console.error('Automation browser suite exceeded 240 seconds'); process.exit(1); }, 240_000);

async function context() {
  const ctx = await browser.newContext();
  ctx.setDefaultTimeout(10_000);
  ctx.on('page', (page) => page.on('pageerror', (error) => failures.push(error.message)));
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === base) return route.continue();
    // Analytics is blocked too; unexpected provider/external traffic fails the suite.
    if (url.hostname !== 'analytics.potiondex.com') failures.push(`Unexpected external request: ${url.origin}${url.pathname}`);
    return route.abort();
  });
  return ctx;
}
async function storageEmpty(page) {
  assert.deepEqual(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })), { local: 0, session: 0 });
}
async function noPrivateText(page, privateText, scenario) {
  // Collect privacy regressions so all independent flows still get exercised.
  // The final assertion fails the suite; this is not an expected-failure exemption.
  if ((await page.locator('#automation-desk').textContent()).includes(privateText)) {
    failures.push(`${scenario}: private text retained in DOM (${await page.locator('#approval-label').textContent()})`);
  }
}
async function safeLinks(locator) {
  for (const anchor of await locator.locator('a').all()) {
    const url = new URL(await anchor.getAttribute('href'));
    assert.equal(url.protocol, 'https:');
    assert(Object.values(providerUrls).some((allowed) => new URL(allowed).hostname === url.hostname));
    assert.equal(url.username + url.password + url.port, '');
    assert.equal(await anchor.getAttribute('target'), '_blank');
    assert.deepEqual(new Set((await anchor.getAttribute('rel')).split(' ')), new Set(['noopener', 'noreferrer']));
  }
}

// Each fixture owns its complete API state. UUID snapshots and times match the real contract.
async function fixture(flow, label, mode = 'normal') {
  const ctx = await context();
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date('2026-12-06T12:00:00Z') });
  const source = { id: `${label}-source`, title: `${label} private source`, url: providerUrls[flow.source] };
  const destination = { id: `${label}-destination`, title: `${label} private destination`, url: providerUrls[flow.destination] };
  const existingUrl = flow.destination === 'asana' ? 'https://app.asana.com/0/30/40' : flow.destination === 'monday' ? 'https://tenant.monday.com/boards/30/pulses/40' : destination.url;
  const createdUrl = flow.destination === 'asana' ? 'https://app.asana.com/0/30/41' : flow.destination === 'monday' ? 'https://tenant.monday.com/boards/30/pulses/41' : destination.url;
  const scriptText = `<script>window.privateLeak = true</script><img src=x onerror="window.privateLeak=true"> ${label}`;
  const recipient = 'reviewed.contact@example.test';
  const calls = [];
  let connected = true;
  let expiresAt;
  let plan;
  let delayed;
  let release;
  const requestSeen = new Promise((resolve) => { delayed = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  await ctx.route('**/api/private/**', async (route) => {
    try {
      const req = route.request();
      const url = new URL(req.url());
      const action = url.pathname.split('/').at(-1);
      const now = await req.frame().evaluate(() => Date.now());
      expiresAt ??= now + 1_200_000;
      const body = req.method() === 'POST' ? req.postDataJSON() : undefined;
      calls.push({ action, method: req.method(), body, search: url.search });
      let data;
      let status = 200;
      if (action === 'disconnect') {
        assert.equal(url.pathname, '/api/private/disconnect');
        assert.equal(req.method(), 'POST'); assert.deepEqual(body, {});
        connected = false; plan = undefined; data = { ok: true };
      } else {
        assert.equal(url.pathname, `/api/private/automation/${flow.id}/${action}`);
        if (action === 'status') {
          assert.equal(req.method(), 'GET');
          data = { configured: { [flow.source]: true, [flow.destination]: true }, connected: { [flow.source]: connected, [flow.destination]: connected }, expiresAt: connected ? expiresAt : null, running: false };
        } else if (action === 'resources') {
          assert.equal(req.method(), 'GET');
          assert.deepEqual([...url.searchParams.keys()], ['kind']);
          const kind = url.searchParams.get('kind'); assert(['source', 'destination'].includes(kind));
          const resource = kind === 'source' ? source : destination;
          data = { resources: [resource, { ...resource, id: `${resource.id}-other`, title: `${label} other ${kind}` }] };
        } else if (action === 'preview') {
          assert.equal(req.method(), 'POST');
          assert.deepEqual(body, { sourceId: await page.locator('#source-resource').inputValue(), destinationId: await page.locator('#destination-resource').inputValue(), date: flow.dateMode === 'none' ? '2026-12-06' : await page.locator('#brew-date').inputValue() });
          assert.equal(req.headers()['content-type'], 'application/json');
          const existing = { id: 'existing', title: `${label} verified match`, url: existingUrl };
          plan = { id: randomUUID(), potionId: flow.id, expiresAt: now + 300_000, selection: body, source, destination, items: [
            { id: 'new', title: scriptText, body: `PotionDex ${flow.id}: new\n\n${scriptText}`, sourceUrl: source.url, marker: `PotionDex ${flow.id}: new`, action: 'create', ...(flow.destination === 'gmail' ? { recipient } : {}) },
            { id: 'old', title: `${label} old item`, body: `PotionDex ${flow.id}: old\n\nAlready imported`, sourceUrl: source.url, marker: `PotionDex ${flow.id}: old`, action: 'skip', existing },
          ] };
          if (mode === 'unsafe') {
            plan.items[0].sourceUrl = 'javascript:window.privateLeak=true';
            plan.items[1].existing.url = 'https://www.notion.so.attacker.test/stolen';
            plan.items.push(...['https://user:pass@github.com/private', 'https://github.com:444/private', 'http://github.com/private', '/relative', 'https://evil.test/private'].map((sourceUrl, i) => ({ ...plan.items[0], id: `unsafe-${i}`, sourceUrl })));
          }
          if (mode === 'empty') plan.items = [];
          if (mode === 'foreign-tenant') plan.items[1].existing.url = 'https://other-tenant.monday.com/boards/30/pulses/40';
          if (mode === 'all-skips') plan.items[0] = { ...plan.items[0], action: 'skip', existing };
          data = { plan };
          if (mode === 'preview-error') { status = 502; data = { error: 'Unable to verify this source. No writes were proposed.' }; }
        } else if (action === 'run') {
          assert.equal(req.method(), 'POST'); assert(plan);
          assert.deepEqual(body, { previewId: plan.id }); // No source, date, text, recipients, or destination accepted.
          assert.equal(req.headers()['content-type'], 'application/json');
          const created = plan.items.filter((item) => item.action === 'create').map((item) => ({ id: item.id, title: item.title, url: mode === 'foreign-tenant' ? 'https://other-tenant.monday.com/boards/30/pulses/41' : createdUrl }));
          const skipped = plan.items.filter((item) => item.action === 'skip').map((item) => item.existing);
          expiresAt = now + 1_200_000;
          data = { issueCount: plan.items.length, createdCount: created.length, skippedCount: skipped.length, created, skipped, destination, connectionsRetained: true, sessionExpiresAt: expiresAt };
          plan = undefined;
          if (mode === 'partial') { status = 502; data = { ...data, skipped: [], skippedCount: 0, partial: true, error: 'Provider paused after one confirmed write.' }; }
        } else throw new Error(`Unexpected action ${action}`);
      }
      if ((mode === 'delay-preview' && action === 'preview') || (mode === 'delay-run' && action === 'run')) { delayed(); await gate; }
      await route.fulfill({ status, headers: { 'Cache-Control': 'no-store' }, json: data });
    } catch (error) { failures.push(error.stack); await route.abort().catch(() => {}); }
  });
  await page.goto(`${base}/private/brew/${flow.id}`);
  await page.waitForFunction(() => !document.querySelector('#source-resource').disabled);
  assert.equal(await page.locator('#automation-desk').getAttribute('data-potion-id'), flow.id);
  assert.equal(await page.locator('#brew-date').count(), flow.dateMode === 'none' ? 0 : 1);
  if (flow.dateMode !== 'none') assert.equal(await page.locator('#brew-date').inputValue(), flow.id === 'calendar-notion-prep' ? '2026-12-07' : '2026-12-06');
  await page.selectOption('#source-resource', source.id);
  await page.selectOption('#destination-resource', destination.id);
  assert(await page.locator('#approve-automation').isDisabled());
  assert(await page.locator('#run-automation').isDisabled());
  const preview = async () => {
    await page.locator('#preview-automation').click();
    await page.waitForFunction(() => !document.querySelector('#approve-automation').disabled);
    assert(!(await page.locator('#approve-automation').isChecked()));
    assert(await page.locator('#run-automation').isDisabled());
  };
  const approve = async () => { await page.locator('#approve-automation').check(); assert(await page.locator('#run-automation').isEnabled()); };
  const run = async () => {
    await page.locator('#run-automation').click();
    await page.locator('#automation-result').waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('#preview-automation').disabled);
  };
  return { ctx, page, calls, source, destination, existingUrl, createdUrl, scriptText, recipient, preview, approve, run, requestSeen, release, setMode: (value) => { mode = value; } };
}

try {
  // Type-only imports must stay erased: inspect shipped JavaScript, not source intent.
  for (const entry of await readdir('dist/client/_astro', { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    const code = await readFile(`dist/client/_astro/${entry.name}`, 'utf8');
    assert.doesNotMatch(code, /node:crypto|node:buffer|PotionCreateItem|ASANA_CLIENT_SECRET|MONDAY_CLIENT_SECRET|oauth_ms\/oauth\/token|app\.asana\.com\/api\/1\.0|app\.asana\.com\/-\/token_info/, `Server code leaked into client bundle: ${entry.name}`);
  }
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Built server did not start')), 20_000);
    server.once('error', (error) => { clearTimeout(timeout); reject(error); });
    server.once('exit', (code) => { clearTimeout(timeout); reject(new Error(`Built server exited: ${code}`)); });
    const started = (chunk) => { if (chunk.toString().includes('Server listening')) { clearTimeout(timeout); resolve(); } };
    server.stdout.on('data', started); server.stderr.on('data', started);
  });
  browser = await chromium.launch({ headless: true });
  const actual = await context();
  const page = await actual.newPage();
  await page.goto(base);
  for (const flow of flows) {
    assert.equal(await page.locator(`#everyday-work a[href="/private/brew/${flow.id}"]`).count(), 1);
    assert.equal(await page.locator(`#everyday-work a[href="/recipes/${flow.id}"]`).count(), 1);
  }
  for (const flow of flows) {
    await page.goto(`${base}/recipes/${flow.id}`);
    assert(await page.getByRole('link', { name: 'Brew this Potion on PotionDex →', exact: true }).isVisible());
    await page.locator('#open-equip').click();
    assert(await page.locator('.equip-tab[data-client="vscode"]').isVisible());
    await page.locator('.equip-tab[data-client="potiondex"]').click();
    assert.equal(await page.getByRole('link', { name: 'Open the brewing desk', exact: true }).getAttribute('href'), `/private/brew/${flow.id}`);
    const response = await page.goto(`${base}/private/brew/${flow.id}`);
    assert.equal(response.status(), 200); assert.match(response.headers()['cache-control'], /no-store/);
    assert.equal(response.headers()['referrer-policy'], 'no-referrer');
    assert.match(await page.locator('meta[name="robots"]').getAttribute('content'), /noindex.*nofollow/);
    await page.waitForFunction(() => document.querySelector('#connection-help').textContent !== 'Checking the pantry…');
    for (const provider of [flow.source, flow.destination]) {
      assert.equal(await page.locator(`#status-${provider}`).textContent(), 'Needs operator setup');
      assert.equal(await page.locator(`#connect-${provider}`).getAttribute('href'), `/api/private/oauth/start?provider=${provider}&potion=${flow.id}`);
    }
    for (const id of ['source-resource', 'destination-resource', 'refresh-resources', 'preview-automation', 'approve-automation', 'run-automation']) assert(await page.locator(`#${id}`).isDisabled());
    for (const id of ['source-resource', 'destination-resource']) {
      assert.equal(await page.locator(`#${id} option`).count(), 1);
      assert.equal(await page.locator(`#${id}`).inputValue(), '');
      assert.doesNotMatch(await page.locator(`#${id}`).textContent(), /mock|fixture|demo|Alice|Bob|STARRED|Inbox|Project|Board/i);
    }
    if (flow.icon) {
      assert((await page.locator('h1').textContent()).includes(flow.icon));
      assert.equal(await page.locator('#brew-date').count(), flow.dateMode === 'none' ? 0 : 1);
      assert.match(await page.locator('#automation-desk').textContent(), flow.source === 'slack' ? /Slack stays unchanged/ : /Gmail stays unchanged/);
      if (flow.source === 'slack') {
        assert.match(await page.locator('#automation-desk').textContent(), /first 180 characters/);
        assert.doesNotMatch(await page.locator('#automation-desk').textContent(), /Up to ten due or overdue deals|Only Starred/);
      }
    }
    const status = await actual.request.get(`${base}/api/private/automation/${flow.id}/status`);
    assert.match(status.headers()['cache-control'], /no-store/);
    assert.deepEqual(await status.json(), { configured: { [flow.source]: false, [flow.destination]: false }, connected: { [flow.source]: false, [flow.destination]: false }, expiresAt: null, running: false });
    for (const kind of ['source', 'destination']) {
      const response = await actual.request.get(`${base}/api/private/automation/${flow.id}/resources?kind=${kind}`);
      assert.equal(response.status(), 401); assert.match(response.headers()['cache-control'], /no-store/);
    }
    for (const action of ['preview', 'run']) {
      const response = await actual.request.post(`${base}/api/private/automation/${flow.id}/${action}`, { headers: { Origin: base }, data: action === 'run' ? { previewId: randomUUID() } : { sourceId: 'source', destinationId: 'destination', date: '2026-12-06' } });
      assert.equal(response.status(), 401); assert.match(response.headers()['cache-control'], /no-store/);
    }
    await page.locator('#disconnect-automation').click();
    await page.getByText('Desk cleared. Reconnect whenever you’re ready.', { exact: true }).waitFor();
    await storageEmpty(page);
    for (const width of [390, 320]) { await page.setViewportSize({ width, height: 844 }); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${flow.id}: overflow at ${width}px`); }
  }
  assert.equal((await actual.request.get(`${base}/private/brew/not-a-potion`)).status(), 404);
  for (const path of ['not-a-potion/status', `${flows[0].id}/unknown`]) {
    const response = await actual.request.get(`${base}/api/private/automation/${path}`);
    assert.equal(response.status(), 404); assert.match(response.headers()['cache-control'], /no-store/);
  }
  await actual.close();
  console.log(`PASS actual built routes: ${flows.length} disconnected desks, unknown 404s, API guards, private headers, shelf/native links, mobile; no bundled server adapters`);

  for (const flow of flows) {
    const a = await fixture(flow, 'Alice');
    const b = await fixture(flow, 'Bob');
    await a.preview(); await b.preview();
    assert.equal(a.calls.filter((call) => call.action === 'run').length, 0);
    assert.equal(await a.page.locator('#preview-items li').count(), 2);
    assert.match(await a.page.locator('#preview-summary').textContent(), /1 to create · 1 matched imports/);
    assert((await a.page.locator('#preview-summary').textContent()).includes(a.destination.title));
    assert(!(await a.page.locator('#automation-desk').textContent()).includes('Bob private'));
    assert(!(await b.page.locator('#automation-desk').textContent()).includes('Alice private'));
    assert((await a.page.locator('#preview-items pre').first().textContent()).includes(a.scriptText));
    assert.equal(await a.page.locator('#preview-items pre').first().textContent(), `PotionDex ${flow.id}: new\n\n${a.scriptText}`);
    assert.equal(await a.page.locator('#approval-label').textContent(), `I approve up to 1 new ${flow.destination === 'gmail' ? 'drafts (never sent)' : 'items'}, with only the exact text${flow.destination === 'gmail' ? ' and recipients' : ''} shown here, inside “${a.destination.title}”.`);
    assert.equal(await a.page.locator('#preview-items script, #preview-items img').count(), 0);
    assert.equal(await a.page.evaluate(() => window.privateLeak), undefined);
    assert.equal(await a.page.getByRole('link', { name: 'Open matched item: Alice verified match', exact: true }).getAttribute('href'), a.existingUrl);
    await safeLinks(a.page.locator('#preview-items'));
    if (flow.destination === 'gmail') {
      assert(await a.page.getByText(`Draft recipient: ${a.recipient} — never sent`, { exact: true }).isVisible());
      assert.match(await a.page.locator('#approval-label').textContent(), /drafts \(never sent\).*exact text and recipients/);
      assert.match(await a.page.locator('#run-automation').textContent(), /Create reviewed drafts/);
    }
    await a.approve(); await b.approve(); await a.run();
    assert.equal(await a.page.locator('#result-title').textContent(), 'Your little wins have landed.');
    assert.match(await a.page.locator('#result-detail').textContent(), /Confirmed: 1 created · 1 matched imports · 2 reviewed/);
    assert.match(await a.page.locator('#result-detail').textContent(), /Connections stay ready/);
    assert.equal(await a.page.locator('#result-links li').count(), 2);
    assert.equal(await a.page.locator('#result-destination a').getAttribute('href'), a.destination.url);
    assert.equal(await a.page.locator('#result-links a').first().getAttribute('href'), a.createdUrl);
    await safeLinks(a.page.locator('#automation-result'));
    for (const provider of [flow.source, flow.destination]) assert.equal(await a.page.locator(`#status-${provider}`).textContent(), 'Ready to brew');
    assert.equal(await a.page.locator('#destination-resource').inputValue(), a.destination.id);
    assert.equal(await a.page.locator('#source-resource').inputValue(), a.source.id);
    assert(await a.page.locator('#run-automation').isDisabled());
    assert(await b.page.locator('#run-automation').isEnabled());
    assert.equal(b.calls.filter((call) => call.action === 'run').length, 0);
    const previewCount = a.calls.filter((call) => call.action === 'preview').length;
    a.setMode('all-skips'); await a.preview(); await a.approve(); await a.run();
    assert.match(await a.page.locator('#result-detail').textContent(), /Confirmed: 0 created · 2 matched imports/);
    assert.equal(a.calls.filter((call) => call.action === 'preview').length, previewCount + 1); // Run never silently previews again.
    assert.equal(a.calls.filter((call) => call.action === 'run').length, 2);
    a.setMode('empty'); await a.preview();
    assert.match(await a.page.locator('#preview-summary').textContent(), /No eligible items/);
    await a.approve(); await a.run();
    assert.match(await a.page.locator('#result-detail').textContent(), /Confirmed: 0 created · 0 matched imports · 0 reviewed/);
    for (const width of [390, 320]) { await b.page.setViewportSize({ width, height: 844 }); assert(await b.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${flow.id}: populated overflow at ${width}px`); }
    await storageEmpty(a.page); await storageEmpty(b.page);
    await a.page.evaluate(() => dispatchEvent(new Event('pagehide')));
    for (const id of ['preview-items', 'preview-summary', 'result-title', 'result-detail', 'result-destination', 'result-links', 'source-resource', 'destination-resource']) assert.equal(await a.page.locator(`#${id}`).textContent(), '');
    await noPrivateText(a.page, 'Alice private', `${flow.id}/pagehide`);
    assert(await a.page.locator('#run-automation').isDisabled()); await storageEmpty(a.page);

    // Every user choice and every replacement preview invalidates checked consent.
    for (const input of ['source-resource', 'destination-resource', ...(flow.dateMode === 'none' ? [] : ['brew-date'])]) {
      if (input === 'brew-date') await b.page.fill('#brew-date', '2026-12-08');
      else await b.page.selectOption(`#${input}`, `${input === 'source-resource' ? b.source.id : b.destination.id}-other`);
      if (input === 'brew-date') await b.page.locator('#brew-date').dispatchEvent('change');
      assert(await b.page.locator('#automation-preview').isHidden());
      assert(!(await b.page.locator('#approve-automation').isChecked()));
      assert(await b.page.locator('#run-automation').isDisabled());
      await b.preview(); await b.approve();
    }
    await b.preview(); await b.approve();
    await b.page.locator('#refresh-resources').click();
    await b.page.waitForFunction(() => !document.querySelector('#preview-automation').disabled);
    assert(await b.page.locator('#automation-preview').isHidden());
    assert(!(await b.page.locator('#approve-automation').isChecked()));
    await b.preview(); await b.approve(); await b.page.clock.fastForward(300_001);
    assert(await b.page.locator('#run-automation').isDisabled());
    assert(await b.page.locator('#automation-preview').isHidden());
    assert.match(await b.page.locator('#preview-status').textContent(), /preview has cooled/);
    assert.equal(b.calls.filter((call) => call.action === 'run').length, 0);
    b.setMode('preview-error'); await b.page.locator('#preview-automation').click();
    await b.page.getByText('Unable to verify this source. No writes were proposed.', { exact: true }).waitFor();
    assert(await b.page.locator('#run-automation').isDisabled()); assert(await b.page.locator('#automation-preview').isHidden());
    b.setMode('partial'); await b.preview(); await b.approve(); await b.run();
    assert.equal(await b.page.locator('#result-title').textContent(), 'A little pause in the potion.');
    assert.match(await b.page.locator('#result-detail').textContent(), /Confirmed: 1 created · 0 matched imports.*nothing was rolled back/);
    assert.equal(await b.page.locator('#result-links a').count(), 1);
    assert.equal(await b.page.locator('#result-destination a').count(), 1);
    await safeLinks(b.page.locator('#automation-result'));
    for (const provider of [flow.source, flow.destination]) assert.equal(await b.page.locator(`#status-${provider}`).textContent(), 'Ready to brew');
    await b.page.locator('#disconnect-automation').click();
    await b.page.getByText('Desk cleared. Reconnect whenever you’re ready.', { exact: true }).waitFor();
    assert.equal(await b.page.locator('#result-links a').count(), 0); assert.equal(await b.page.locator('#preview-items li').count(), 0);
    await noPrivateText(b.page, 'Bob private', `${flow.id}/disconnect`);
    await storageEmpty(b.page); await a.ctx.close(); await b.ctx.close();

    for (const mode of ['delay-preview', 'delay-run']) {
      const f = await fixture(flow, 'Delayed', mode);
      if (mode === 'delay-run') { await f.preview(); await f.approve(); await f.page.locator('#run-automation').click(); }
      else await f.page.locator('#preview-automation').click();
      await f.requestSeen;
      await f.page.locator('#disconnect-automation').click();
      await f.page.getByText('Desk cleared. Reconnect whenever you’re ready.', { exact: true }).waitFor();
      const responseSeen = f.page.waitForResponse((response) => response.url().endsWith(mode === 'delay-run' ? '/run' : '/preview'));
      f.release(); await responseSeen;
      // Flush the fetch continuation, not a wall-clock sleep.
      await f.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert(await f.page.locator('#automation-preview').isHidden()); assert(await f.page.locator('#automation-result').isHidden());
      await noPrivateText(f.page, 'Delayed private', `${flow.id}/${mode}`);
      assert.equal(await f.page.locator('#preview-items li, #result-links li').count(), 0);
      assert(await f.page.locator('#run-automation').isDisabled()); await storageEmpty(f.page); await f.ctx.close();
    }
    console.log(`CHECKED ${flow.id}: requests, isolation, consent/expiry, repeat/empty/duplicate brews, partial evidence, late response suppression, text safety and storage; DOM privacy failures collected`);
  }
  const unsafe = await fixture(flows[3], 'Unsafe', 'unsafe');
  await unsafe.preview();
  assert.equal(await unsafe.page.locator('#preview-items a').count(), 1); // Only the second item's valid source survives.
  await safeLinks(unsafe.page.locator('#preview-items')); await unsafe.ctx.close();
  const foreign = await fixture(flows.find((flow) => flow.destination === 'monday'), 'Tenant-bound', 'foreign-tenant');
  await foreign.preview();
  assert.equal(await foreign.page.locator('#preview-items a[href*="other-tenant"]').count(), 0);
  await foreign.approve(); await foreign.run();
  assert.equal(await foreign.page.locator('#result-links a').count(), 0);
  assert.equal(await foreign.page.locator('#result-destination a').getAttribute('href'), providerUrls.monday);
  await foreign.ctx.close();
  assert.deepEqual(failures, []);
  console.log('PASS malicious evidence URL filtering; no external provider traffic or browser errors');
} finally {
  clearTimeout(watchdog);
  await browser?.close();
  server.kill();
}