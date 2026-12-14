import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL as route } from '../src/pages/api/private/automation/[id]/[action]';
import { AutomationAdapterError, createAutomationItem, findAutomationMatch, listAutomationResources, previewAutomation, verifyAutomationResources } from '../src/utils/automation-adapters';
import type { AutomationId, AutomationItem, Resource } from '../src/utils/automation-adapters';
import { automations, hostedPath } from '../src/utils/automation-catalog';
import { getPrivateOAuthScopes, oauthProviders } from '../src/utils/private-oauth-errors';
import { claimBrew } from '../src/utils/private-linear-notion';
import { clearPrivateSession, createOAuthState, getOrCreatePrivateSession, getPrivateSession, setProviderToken } from '../src/utils/private-session';
import type { PrivateSession } from '../src/utils/private-session';
import { POST as disconnect } from '../src/pages/api/private/disconnect';
import { GET as callback } from '../src/pages/api/private/oauth/callback';
import { GET as startOAuth } from '../src/pages/api/private/oauth/start';
import { POST as selectNotionDestination } from '../src/pages/api/private/destinations';

vi.mock('../src/utils/automation-adapters', async (original) => ({
  ...await original<typeof import('../src/utils/automation-adapters')>(),
  listAutomationResources: vi.fn(), previewAutomation: vi.fn(), verifyAutomationResources: vi.fn(),
  findAutomationMatch: vi.fn(), createAutomationItem: vi.fn(),
}));
const origin = 'https://potiondex.test';
const defaultId: AutomationId = 'slack-linear-intake';
const ids = automations.map((automation) => automation.id as AutomationId);
const selection = { sourceId: 'source', destinationId: 'destination', date: '2026-12-06' };
const source: Resource = { id: 'source', title: 'My source' };
const destination: Resource = { id: 'destination', title: 'My destination' };
const result: Resource = { id: 'written', title: 'Confirmed item' };
const sessions: PrivateSession[] = [];
const releases: Array<() => void> = [];
function request(session?: PrivateSession, body?: unknown, url = `${origin}/api/private/status`, requestOrigin = origin) {
  return new Request(url, { method: body === undefined ? 'GET' : 'POST', headers: {
    ...(session ? { cookie: `pd_private_session=${session.id}` } : {}), origin: requestOrigin, 'Content-Type': 'application/json',
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
function context(req: Request) { return { request: req, url: new URL(req.url) } as Parameters<typeof callback>[0]; }
function call(action: string, session?: PrivateSession, body?: unknown, id: string = defaultId, query = '', requestOrigin = origin) {
  const req = request(session, body, `${origin}/api/private/automation/${id}/${action}${query}`, requestOrigin);
  return route({ ...context(req), params: { id, action } });
}
function user(name = 'alice', id: AutomationId = defaultId, allProviders = false) {
  const session = getOrCreatePrivateSession(request());
  sessions.push(session);
  const automation = automations.find((automation) => automation.id === id)!;
  const providers = allProviders ? Object.keys(oauthProviders) as Array<keyof typeof oauthProviders> : [automation.sourceProvider, automation.destinationProvider];
  for (const provider of providers) {
    const scopes = [...new Set(ids.flatMap((potionId) => getPrivateOAuthScopes(provider, hostedPath(potionId)!)))];
    expect(setProviderToken(session.id, provider, `token-${name}-${provider}`, Date.now(), { scopes })).toBe(true);
  }
  return session;
}
function item(id = 'item', action: 'create' | 'skip' = 'create'): AutomationItem {
  return { id, title: `Reviewed ${id}`, body: 'Reviewed private body', sourceUrl: 'https://linear.app/source', marker: `marker-${id}`, action, ...(action === 'skip' ? { existing: result } : {}) };
}
function approve(session: PrivateSession, items = [item()], id: AutomationId = defaultId) {
  session.automationPlan = { id: crypto.randomUUID(), potionId: id, expiresAt: Date.now() + 300_000, selection: { ...selection }, source: { ...source }, destination: { ...destination }, items };
  return { previewId: session.automationPlan.id };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listAutomationResources).mockImplementation(async (_id, kind, _tokens, assertActive) => { assertActive?.(); return [kind === 'source' ? source : destination]; });
  vi.mocked(previewAutomation).mockResolvedValue([item()]);
  vi.mocked(verifyAutomationResources).mockResolvedValue();
  vi.mocked(findAutomationMatch).mockResolvedValue(undefined);
  vi.mocked(createAutomationItem).mockResolvedValue(result);
});
afterEach(() => {
  releases.splice(0).forEach((release) => release());
  sessions.splice(0).forEach((session) => clearPrivateSession(request(session)));
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks();
});

describe('allowlisted private status and scoped resources', () => {
  it('keeps the hosted catalog at ten flows with all Gmail imports date-free and Slack intake UTC-dated', () => {
    expect(new Set(ids)).toEqual(new Set(['slack-linear-intake', 'github-slack-digest', 'calendar-notion-prep', 'gmail-notion-inbox', 'hubspot-gmail-followup', 'gmail-linear-tasks', 'gmail-asana-tasks', 'gmail-monday-items', 'slack-asana-intake', 'slack-monday-intake']));
    for (const automation of automations.filter((automation) => automation.sourceProvider === 'gmail')) expect(automation.dateMode).toBe('none');
    for (const automation of automations.filter((automation) => automation.sourceProvider === 'slack')) expect(automation.dateMode).toBeUndefined();
  });
  it.each(ids)('%s exposes only required-provider configured/connected flags and safe session state', async (id) => {
    const session = user('alice', id);
    const automation = automations.find((automation) => automation.id === id)!;
    for (const provider of [automation.sourceProvider, automation.destinationProvider]) {
      const env = oauthProviders[provider].env;
      vi.stubEnv(`${env}_CLIENT_ID`, 'operator-id'); vi.stubEnv(`${env}_CLIENT_SECRET`, 'operator-secret');
    }
    approve(session, [item()], id);
    const response = await call('status', session, undefined, id);
    const data = await response.json();
    expect(data).toEqual({ configured: { [automation.sourceProvider]: true, [automation.destinationProvider]: true }, connected: { [automation.sourceProvider]: true, [automation.destinationProvider]: true }, expiresAt: session.expiresAt, running: false });
    expect(JSON.stringify(data)).not.toMatch(/token-|operator-|marker-|Reviewed|scope/);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('vary')).toBe('Cookie, Origin');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(listAutomationResources).not.toHaveBeenCalled();
  });
  it('returns safe disconnected status without creating a session', async () => {
    const data = await (await call('status')).json();
    expect(data).toMatchObject({ connected: { slack: false, linear: false }, expiresAt: null, running: false });
  });
  it.each([
    ['slack-linear-intake', 'linear', ['read']],
    ['slack-linear-intake', 'linear', undefined],
    ['gmail-linear-tasks', 'linear', ['read']],
    ['gmail-linear-tasks', 'linear', undefined],
    ['github-slack-digest', 'slack', ['channels:read', 'groups:read', 'channels:history', 'groups:history', 'users:read']],
    ['github-slack-digest', 'slack', ['channels:read', 'groups:read', 'chat:write']],
    ['hubspot-gmail-followup', 'gmail', ['https://www.googleapis.com/auth/gmail.readonly']],
  ] as const)('rejects insufficient reused %s/%s grants', async (id, provider, scopes) => {
    const session = user('alice', id);
    session.providerScopes![provider] = scopes ? [...scopes] : undefined;
    expect((await (await call('status', session, undefined, id)).json()).connected[provider]).toBe(false);
    expect((await call('preview', session, selection, id)).status).toBe(401);
    expect((await call('resources', session, undefined, id, '?kind=destination')).status).toBe(401);
    expect(previewAutomation).not.toHaveBeenCalled();
  });
  it('lists only the requested authorized provider with the current user token', async () => {
    const alice = user(); const bob = user('bob');
    vi.mocked(listAutomationResources).mockImplementation(async (_id, _kind, tokens) => [{ id: tokens.slack!.includes('alice') ? 'alice' : 'bob', title: 'Private choice' }]);
    expect(await (await call('resources', alice, undefined, defaultId, '?kind=source')).json()).toEqual({ resources: [{ id: 'alice', title: 'Private choice' }] });
    expect(await (await call('resources', bob, undefined, defaultId, '?kind=source')).json()).toEqual({ resources: [{ id: 'bob', title: 'Private choice' }] });
    expect(vi.mocked(listAutomationResources).mock.calls[0][2]).toEqual({ slack: 'token-alice-slack' });
    expect(alice.running).toBe(false); expect(bob.running).toBe(false);
    delete alice.providers.linear;
    expect((await call('resources', alice, undefined, defaultId, '?kind=source')).status).toBe(200);
    expect((await call('resources', alice, undefined, defaultId, '?kind=destination')).status).toBe(401);
  });
  it.each(['', '?kind=other', '?kind=source&kind=destination', '?kind=source&token=client'])('rejects ambiguous resource queries %s', async (query) => {
    expect((await call('resources', user(), undefined, defaultId, query)).status).toBe(400);
    expect(listAutomationResources).not.toHaveBeenCalled();
  });
  it.each(['disconnect', 'sessionExpiry', 'providerExpiry', 'tokenChange'])('suppresses late resources and clears plans after %s', async (change) => {
    const session = user(); approve(session);
    vi.mocked(listAutomationResources).mockImplementation(async () => {
      if (change === 'disconnect') clearPrivateSession(request(session));
      if (change === 'sessionExpiry') session.expiresAt = Date.now() - 1;
      if (change === 'providerExpiry') session.providerExpiresAt = { slack: Date.now() - 1 };
      if (change === 'tokenChange') session.providers.slack = 'changed';
      return [source];
    });
    const response = await call('resources', session, undefined, defaultId, '?kind=source');
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain('My source');
    expect(session.automationPlan).toBeUndefined(); expect(session.running).toBe(false);
  });
  it('uses the existing global 20-operation budget and per-session lock', async () => {
    const session = user(); session.running = true;
    expect((await call('resources', session, undefined, defaultId, '?kind=source')).status).toBe(409);
    session.running = false;
    for (let index = 0; index < 20; index++) releases.push(claimBrew(user(`busy-${index}`))!);
    expect((await call('preview', session, selection)).status).toBe(429);
    expect((await call('resources', session, undefined, defaultId, '?kind=source')).status).toBe(429);
    expect((await call('run', session, approve(session))).status).toBe(429);
    expect(session.automationPlan).toBeDefined(); expect(session.running).toBe(false);
  });
  it('rejects unknown ids, actions and methods without invoking providers', async () => {
    expect((await call('status', undefined, undefined, 'constructor')).status).toBe(404);
    expect((await call('delete')).status).toBe(404);
    const response = await call('run'); expect(response.status).toBe(405); expect(response.headers.get('allow')).toBe('POST');
    expect((await call('status', user(), {})).status).toBe(405);
    expect(listAutomationResources).not.toHaveBeenCalled();
  });
});

describe('read-only, expiring server-owned previews', () => {
  it.each(ids)('%s binds named authorized resources and reviewed content to this session', async (id) => {
    const alice = user('alice', id); const bob = user('bob', id);
    approve(alice, [item('old')], id);
    const response = await call('preview', alice, selection, id);
    expect(response.status).toBe(200);
    const { plan } = await response.json();
    expect(plan).toMatchObject({ potionId: id, source, destination, selection, items: [item()] });
    expect(alice.automationPlan?.id).toBe(plan.id); expect(bob.automationPlan).toBeUndefined();
    expect(plan.expiresAt).toBeLessThanOrEqual(Date.now() + 300_000);
    expect(createAutomationItem).not.toHaveBeenCalled(); expect(findAutomationMatch).not.toHaveBeenCalled();
  });
  it.each(['session', 'provider'])('caps preview lifetime at %s expiry', async (expiry) => {
    const session = user(); const bound = Date.now() + 25_000;
    if (expiry === 'session') session.expiresAt = bound; else session.providerExpiresAt = { linear: bound };
    expect((await (await call('preview', session, selection)).json()).plan.expiresAt).toBe(bound);
    expect(session.expiresAt).toBe(expiry === 'session' ? bound : session.expiresAt);
  });
  it.each([{ ...selection, date: '2026-02-30' }, { ...selection, issues: [] }, { ...selection, sourceId: '' }, { ...selection, destinationId: 'has spaces' }, { destinationId: 'destination' }])('strictly validates payload and invalidates old choice: %j', async (payload) => {
    const session = user(); approve(session);
    expect((await call('preview', session, payload)).status).toBe(400);
    expect(session.automationPlan).toBeUndefined(); expect(previewAutomation).not.toHaveBeenCalled();
  });
  it('does not read source content for an unauthorized selection', async () => {
    const session = user(); approve(session);
    expect((await call('preview', session, { ...selection, destinationId: 'foreign' })).status).toBe(403);
    expect(previewAutomation).not.toHaveBeenCalled(); expect(session.automationPlan).toBeUndefined();
  });
  it.each(['disconnect', 'expiry', 'tokenChange'])('cannot save a preview after %s during an await', async (change) => {
    const session = user();
    vi.mocked(previewAutomation).mockImplementation(async () => {
      if (change === 'disconnect') clearPrivateSession(request(session));
      if (change === 'expiry') session.expiresAt = Date.now() - 1;
      if (change === 'tokenChange') session.providers.linear = 'new-token';
      return [item()];
    });
    expect((await call('preview', session, selection)).status).toBe(409);
    expect(session.automationPlan).toBeUndefined(); expect(session.running).toBe(false);
  });
  it('reconnection and a new destination preview invalidate previous approval', async () => {
    const session = user(); const old = approve(session);
    setProviderToken(session.id, 'linear', 'new-linear', Date.now(), { scopes: ['read', 'write'] });
    expect(session.automationPlan).toBeUndefined();
    expect((await call('run', session, old)).status).toBe(409);
    const second = approve(session);
    vi.mocked(listAutomationResources).mockImplementation(async (_id, kind) => [kind === 'source' ? source : { ...destination, id: 'other' }]);
    expect((await call('preview', session, { ...selection, destinationId: 'other' })).status).toBe(200);
    expect((await call('run', session, second)).status).toBe(409);
  });
  it('also invalidates automation approval when the shared Notion destination is changed', async () => {
    const session = user('alice', 'gmail-notion-inbox');
    const approval = approve(session, [item()], 'gmail-notion-inbox');
    const pageId = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ object: 'page', id: pageId, properties: { title: { type: 'title', title: [{ plain_text: 'New destination' }] } } }))));
    expect((await selectNotionDestination(context(request(session, { pageId })))).status).toBe(200);
    expect(session.automationPlan).toBeUndefined();
    expect((await call('run', session, approval, 'gmail-notion-inbox')).status).toBe(409);
  });
  it('invalidates approval across potion previews, not just across destination choices', async () => {
    const session = user('alice', defaultId, true); const approval = approve(session);
    expect((await call('preview', session, selection, 'gmail-notion-inbox')).status).toBe(200);
    expect(session.automationPlan?.potionId).toBe('gmail-notion-inbox');
    expect((await call('run', session, approval)).status).toBe(409);
  });
});

describe('one-use reviewed execution and accurate evidence', () => {
  it.each(ids)('%s executes only the reviewed snapshot, retains connections, renews its opaque cookie and rejects replay', async (id) => {
    const session = user('alice', id); session.expiresAt = Date.now() + 60_000;
    const approval = approve(session, [item()], id);
    const response = await call('run', session, approval, id);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ issueCount: 1, createdCount: 1, skippedCount: 0, created: [result], skipped: [], destination, connectionsRetained: true, sessionExpiresAt: session.expiresAt });
    expect(response.headers.get('set-cookie')).toContain(`pd_private_session=${session.id}; Path=/api/private; HttpOnly; SameSite=Lax; Max-Age=1200; Secure`);
    expect(session.expiresAt).toBeGreaterThan(Date.now() + 19 * 60_000);
    expect(session.automationPlan).toBeUndefined(); expect(session.running).toBe(false);
    expect(verifyAutomationResources).toHaveBeenCalledWith(id, selection, expect.any(Object), expect.any(Function));
    expect(vi.mocked(createAutomationItem).mock.calls[0][2]).toEqual(item());
    expect(previewAutomation).not.toHaveBeenCalled(); expect(listAutomationResources).not.toHaveBeenCalled();
    expect((await call('run', session, approval, id)).status).toBe(409);
    expect(createAutomationItem).toHaveBeenCalledTimes(1);
  });
  it('handles empty approval truthfully without writing or forcing reconnection', async () => {
    const session = user();
    expect(await (await call('run', session, approve(session, []))).json()).toMatchObject({ issueCount: 0, createdCount: 0, skippedCount: 0, connectionsRetained: true });
    expect(createAutomationItem).not.toHaveBeenCalled(); expect(getPrivateSession(request(session))).toBe(session);
  });
  it('rejects cross-user, cross-potion, expired and client-injected approvals before provider access', async () => {
    const alice = user('alice', defaultId, true); const bob = user('bob', defaultId, true);
    const approval = approve(alice); approve(bob);
    expect((await call('run', bob, approval)).status).toBe(409);
    expect((await call('run', alice, approval, 'gmail-notion-inbox')).status).toBe(409);
    for (const injected of [{ ...approval, issues: [item('injected')] }, { ...approval, selection }, { ...approval, destinationId: 'other' }, {}]) {
      expect((await call('run', alice, injected)).status).toBe(400);
    }
    alice.automationPlan!.expiresAt = Date.now() - 1;
    expect((await call('run', alice, approval)).status).toBe(409);
    expect(verifyAutomationResources).not.toHaveBeenCalled(); expect(createAutomationItem).not.toHaveBeenCalled();
  });
  it('retains and renews live connections even when a reviewed approval is rejected', async () => {
    const session = user(); session.expiresAt = Date.now() + 60_000;
    const response = await call('run', session, { previewId: crypto.randomUUID() });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ connectionsRetained: true, sessionExpiresAt: session.expiresAt, createdCount: 0, skippedCount: 0 });
    expect(response.headers.get('set-cookie')).toContain('Max-Age=1200; Secure');
    expect(session.expiresAt).toBeGreaterThan(Date.now() + 19 * 60_000);
  });
  it('atomically claims approval and blocks all same-session work while running', async () => {
    const session = user(); const approval = approve(session);
    const entered = deferred<void>(); const blocked = deferred<void>();
    vi.mocked(verifyAutomationResources).mockImplementation(async () => { entered.resolve(); await blocked.promise; });
    const running = call('run', session, approval); await entered.promise;
    expect(session.automationPlan).toBeUndefined();
    expect((await call('run', session, approval)).status).toBe(409);
    expect((await call('preview', session, selection)).status).toBe(409);
    expect((await call('resources', session, undefined, defaultId, '?kind=source')).status).toBe(409);
    expect((await (await call('status', session)).json()).running).toBe(true);
    expect(setProviderToken(session.id, 'linear', 'cannot-reconnect')).toBe(false);
    blocked.resolve(); expect((await running).status).toBe(200);
    expect(createAutomationItem).toHaveBeenCalledTimes(1);
  });
  it.each(ids)('%s verifies every Skip before any Create and stops without replacement writes if a later Skip disappeared', async (id) => {
    const session = user('alice', id);
    const response = await call('run', session, approve(session, [item('create-first'), item('lost', 'skip')], id), id);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ createdCount: 0, skippedCount: 0, connectionsRetained: true, error: expect.stringContaining('previously matched') });
    expect(createAutomationItem).not.toHaveBeenCalled(); expect(session.automationPlan).toBeUndefined();
  });
  it('rechecks Skip evidence at execution and counts current resources, not old preview evidence', async () => {
    const session = user(); const current = { id: 'current', title: 'Current matching item' };
    vi.mocked(findAutomationMatch).mockResolvedValue(current);
    const data = await (await call('run', session, approve(session, [item('skip', 'skip')]))).json();
    expect(data).toMatchObject({ createdCount: 0, skippedCount: 1, skipped: [current] });
    expect(findAutomationMatch).toHaveBeenCalledTimes(2); expect(createAutomationItem).not.toHaveBeenCalled();
  });
  it('stops if a preflight Skip disappears at its final recheck', async () => {
    const session = user();
    vi.mocked(findAutomationMatch).mockResolvedValueOnce(result).mockResolvedValueOnce(undefined);
    expect((await call('run', session, approve(session, [item('skip', 'skip')]))).status).toBe(409);
    expect(createAutomationItem).not.toHaveBeenCalled();
  });
  it('counts a new duplicate at the initial Create recheck as Skip', async () => {
    const session = user(); vi.mocked(findAutomationMatch).mockResolvedValue(result);
    expect(await (await call('run', session, approve(session))).json()).toMatchObject({ createdCount: 0, skippedCount: 1, skipped: [result] });
    expect(createAutomationItem).not.toHaveBeenCalled();
  });
  it.each(ids)('%s accurately counts a race duplicate returned by createAutomationItem as Skip, not a write', async (id) => {
    const session = user('alice', id);
    vi.mocked(createAutomationItem).mockImplementation(async (_id, _selection, _item, _tokens, _active, options) => { options?.onDuplicate?.(result); return result; });
    expect(await (await call('run', session, approve(session, [item()], id), id)).json()).toMatchObject({ createdCount: 0, skippedCount: 1, created: [], skipped: [result] });
    expect(createAutomationItem).toHaveBeenCalledTimes(1);
  });
  it('reports partial counts and evidence without reflecting unexpected exception inputs or retrying', async () => {
    const session = user(); session.expiresAt = Date.now() + 60_000;
    vi.mocked(findAutomationMatch).mockImplementation(async (_id, _selection, item) => item.id === 'skip' ? result : undefined);
    vi.mocked(createAutomationItem).mockResolvedValueOnce(result).mockRejectedValueOnce(new Error('private-token provider-input-secret'));
    const response = await call('run', session, approve(session, [item('first'), item('skip', 'skip'), item('failed')]));
    expect(response.status).toBe(502);
    const data = await response.json();
    expect(data).toMatchObject({ issueCount: 3, createdCount: 1, skippedCount: 1, created: [result], skipped: [result], partial: true, connectionsRetained: true });
    expect(data.error).toContain('no automatic retry'); expect(JSON.stringify(data)).not.toMatch(/private-token|provider-input-secret/);
    expect(createAutomationItem).toHaveBeenCalledTimes(2); expect(session.automationPlan).toBeUndefined();
    expect(session.expiresAt).toBeGreaterThan(Date.now() + 19 * 60_000); expect(response.headers.get('set-cookie')).toContain('Secure');
  });
  it('preserves only adapter-sanitized error messages', async () => {
    vi.mocked(verifyAutomationResources).mockRejectedValue(new AutomationAdapterError('Reconnect with the required permissions.'));
    const session = user();
    expect((await (await call('run', session, approve(session))).json()).error).toBe('Reconnect with the required permissions.');
  });
  it('reports confirmed partial evidence but never renews after disconnect during a write', async () => {
    const session = user();
    vi.mocked(createAutomationItem).mockImplementation(async () => { clearPrivateSession(request(session)); return result; });
    const response = await call('run', session, approve(session, [item('first'), item('must-not-run')]));
    expect(await response.json()).toMatchObject({ createdCount: 1, created: [result], partial: true, connectionsRetained: false, sessionExpiresAt: null });
    expect(createAutomationItem).toHaveBeenCalledTimes(1); expect(response.headers.get('set-cookie')).toBeNull();
    expect(getPrivateSession(request(session))).toBeUndefined();
  });
  it.each(['disconnect', 'sessionExpiry', 'providerExpiry', 'tokenChange'])('never renews/revives after %s during a provider operation', async (change) => {
    const session = user();
    vi.mocked(verifyAutomationResources).mockImplementation(async () => {
      if (change === 'disconnect') await disconnect(context(request(session, {})));
      if (change === 'sessionExpiry') session.expiresAt = Date.now() - 1;
      if (change === 'providerExpiry') session.providerExpiresAt = { linear: Date.now() - 1 };
      if (change === 'tokenChange') session.providers.linear = 'changed';
    });
    const response = await call('run', session, approve(session));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ connectionsRetained: false, sessionExpiresAt: null, createdCount: 0 });
    expect(response.headers.get('set-cookie')).toBeNull(); expect(createAutomationItem).not.toHaveBeenCalled();
    if (change === 'disconnect' || change === 'sessionExpiry') expect(getPrivateSession(request(session))).toBeUndefined();
    expect(session.running).toBe(false);
  });
  it.each(['preview', 'run'])('rejects foreign and missing Origin for %s without consuming approval', async (action) => {
    const session = user(); const approval = approve(session);
    for (const untrusted of ['https://evil.test', 'null', '']) expect((await call(action, session, action === 'run' ? approval : selection, defaultId, '', untrusted)).status).toBe(403);
    expect(session.automationPlan?.id).toBe(approval.previewId); expect(verifyAutomationResources).not.toHaveBeenCalled(); expect(previewAutomation).not.toHaveBeenCalled();
  });
});

describe.each(['slack-asana-intake', 'slack-monday-intake'] as const)('%s shared security lifecycle', (id) => {
  it('shares the per-session lock and the global 20-operation budget', async () => {
    const session = user('alice', id); const approval = approve(session, [item()], id);
    session.running = true;
    expect((await call('run', session, approval, id)).status).toBe(409);
    expect((await call('preview', session, selection, id)).status).toBe(409);
    session.running = false;
    for (let n = 0; n < 20; n++) releases.push(claimBrew(user(`busy-${n}`, id))!);
    expect((await call('preview', session, selection, id)).status).toBe(429);
    expect((await call('resources', session, undefined, id, '?kind=source')).status).toBe(429);
    // Even a rejected new preview deliberately invalidates the old approval.
    expect((await call('run', session, approve(session, [item()], id), id)).status).toBe(429);
    expect(createAutomationItem).not.toHaveBeenCalled();
  });
  it('rejects cross-session/potion, client-injected and expired approvals before provider work', async () => {
    const alice = user('alice', id, true); const bob = user('bob', id);
    const approval = approve(alice, [item()], id);
    expect((await call('run', bob, approval, id)).status).toBe(409);
    expect((await call('run', alice, approval, id === 'slack-asana-intake' ? 'slack-monday-intake' : 'slack-asana-intake')).status).toBe(409);
    expect((await call('run', alice, { ...approval, content: 'injected' }, id)).status).toBe(400);
    alice.automationPlan!.expiresAt = Date.now() - 1;
    expect((await call('run', alice, approval, id)).status).toBe(409);
    expect(verifyAutomationResources).not.toHaveBeenCalled(); expect(createAutomationItem).not.toHaveBeenCalled();
  });
  it.each(['slack', 'destination'] as const)('rejects missing scopes and expired %s grants before preview', async (kind) => {
    const session = user('alice', id); const automation = automations.find((a) => a.id === id)!;
    const provider = kind === 'slack' ? 'slack' : automation.destinationProvider;
    const scopes = session.providerScopes![provider];
    session.providerScopes![provider] = [];
    expect((await call('preview', session, selection, id)).status).toBe(401);
    session.providerScopes![provider] = scopes; session.providerExpiresAt = { [provider]: Date.now() - 1 };
    expect((await call('preview', session, selection, id)).status).toBe(401);
    expect(previewAutomation).not.toHaveBeenCalled();
  });
  it('does not write or revive private state after disconnect during a pending preview', async () => {
    const session = user('alice', id);
    vi.mocked(previewAutomation).mockImplementation(async () => { clearPrivateSession(request(session)); return [item()]; });
    expect((await call('preview', session, selection, id)).status).toBe(409);
    expect(session.automationPlan).toBeUndefined(); expect(getPrivateSession(request(session))).toBeUndefined(); expect(createAutomationItem).not.toHaveBeenCalled();
  });
  it('rejects untrusted origins, and retains truthful partial counts without retries', async () => {
    const session = user('alice', id); const approval = approve(session, [item('first'), item('second')], id);
    expect((await call('run', session, approval, id, '', 'https://evil.test')).status).toBe(403);
    expect(session.automationPlan?.id).toBe(approval.previewId);
    vi.mocked(createAutomationItem).mockResolvedValueOnce(result).mockRejectedValueOnce(new Error('SECRET'));
    const response = await call('run', session, approval, id);
    expect(response.status).toBe(502); const body = await response.json();
    expect(body).toMatchObject({ createdCount: 1, skippedCount: 0, created: [result], partial: true, connectionsRetained: true });
    expect(JSON.stringify(body)).not.toContain('SECRET'); expect(createAutomationItem).toHaveBeenCalledTimes(2);
    expect((await call('run', session, approval, id)).status).toBe(409);
  });
});

describe('scope requests and callback grant metadata', () => {
  it.each(['gmail', 'linear'] as const)('seals the new pair’s %s scopes and exact return route; callback query cannot escalate or redirect', async (provider) => {
    const id = 'gmail-linear-tasks';
    const session = user('alice', id);
    const env = oauthProviders[provider].env;
    vi.stubEnv(`${env}_CLIENT_ID`, 'operator-id'); vi.stubEnv(`${env}_CLIENT_SECRET`, 'operator-secret');
    const started = await startOAuth(context(request(session, undefined, `${origin}/api/private/oauth/start?provider=${provider}&potion=${id}`)));
    const auth = new URL(started.headers.get('location')!);
    const expected = provider === 'linear' ? ['read', 'write'] : ['https://www.googleapis.com/auth/gmail.readonly'];
    expect(auth.searchParams.get('scope')?.split(/[ ,]+/)).toEqual(expected);
    const state = auth.searchParams.get('state')!;
    const req = request(session, undefined, `${origin}/api/private/oauth/callback?code=test-code&state=${state}&potion=hubspot-gmail-followup&returnTo=https://evil.test&scope=write`);
    req.headers.set('cookie', `pd_private_session=${session.id}; pd_oauth_state=${state}`);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ access_token: 'new-token', scope: expected.join(' '), expires_in: 600 }))));
    expect((await callback(context(req))).headers.get('location')).toBe(`${origin}/private/brew/${id}?connected=1&provider=${provider}`);
    expect(session.providerScopes?.[provider]).toEqual(expected);
    expect((await callback(context(req))).status).toBe(400);
    expect((await startOAuth(context(request(session, undefined, `${origin}/api/private/oauth/start?provider=notion&potion=${id}`)))).status).toBe(400);
    expect(() => createOAuthState('gmail', session.id, Date.now(), `/private/brew/${id}/extra`)).toThrow('Unsupported OAuth return path');
  });
  it('new pair grants never enable Gmail compose, and legacy Linear read never enables new issue writes', async () => {
    const id = 'gmail-linear-tasks'; const session = user('alice', id, true);
    session.providerScopes!.gmail = getPrivateOAuthScopes('gmail', hostedPath(id)!);
    session.providerScopes!.linear = getPrivateOAuthScopes('linear', '/private/linear-notion');
    expect((await (await call('status', session, undefined, id)).json()).connected).toEqual({ gmail: true, linear: false });
    expect((await (await call('status', session, undefined, 'hubspot-gmail-followup')).json()).connected.gmail).toBe(false);
    expect((await call('preview', session, selection, id)).status).toBe(401);
    expect(previewAutomation).not.toHaveBeenCalled();
  });
  it.each(['session', 'gmail', 'linear'] as const)('new pair cannot run or renew after %s expiry and cannot consume another flow’s approval', async (expiry) => {
    const id = 'gmail-linear-tasks'; const session = user('alice', id, true);
    const approval = approve(session, [item()], id);
    expect((await call('run', session, approval, defaultId)).status).toBe(409);
    if (expiry === 'session') session.expiresAt = Date.now() - 1;
    else session.providerExpiresAt = { [expiry]: Date.now() - 1 };
    const response = await call('run', session, approval, id);
    expect(response.status).toBe(401);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(session.automationPlan).toBeUndefined();
    expect(createAutomationItem).not.toHaveBeenCalled();
  });
  it('requests Slack history for the digest duplicate check, as user scopes only', async () => {
    vi.stubEnv('SLACK_CLIENT_ID', 'operator-id');
    const session = user();
    const response = await startOAuth(context(request(session, undefined, `${origin}/api/private/oauth/start?provider=slack&potion=github-slack-digest`)));
    const authorize = new URL(response.headers.get('location')!);
    expect(authorize.searchParams.get('user_scope')?.split(',')).toEqual(['channels:read', 'groups:read', 'channels:history', 'groups:history', 'chat:write']);
    expect(authorize.searchParams.has('scope')).toBe(false);
  });
  it.each(['linear', 'github', 'hubspot'] as const)('records sealed requested scopes when %s omits grant scopes', async (provider) => {
    const id = provider === 'linear' ? defaultId : provider === 'github' ? 'github-slack-digest' : 'hubspot-gmail-followup';
    const session = user('alice', id); const env = oauthProviders[provider].env;
    vi.stubEnv(`${env}_CLIENT_ID`, 'operator-id'); vi.stubEnv(`${env}_CLIENT_SECRET`, 'operator-secret');
    const state = createOAuthState(provider, session.id, Date.now(), hostedPath(id)!);
    const req = request(session, undefined, `${origin}/api/private/oauth/callback?code=test-code&state=${state}&scope=untrusted&provider=${provider}`);
    req.headers.set('cookie', `pd_private_session=${session.id}; pd_oauth_state=${state}`);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ access_token: 'new-token', expires_in: 600 }))));
    const response = await callback(context(req));
    expect(response.headers.get('location')).toContain('connected=1');
    expect(session.providerScopes?.[provider]).toEqual(getPrivateOAuthScopes(provider, hostedPath(id)!));
    expect(session.providerScopes?.[provider]).not.toContain('untrusted');
    expect(session.providerExpiresAt?.[provider]).toBeLessThanOrEqual(Date.now() + 600_000);
    expect((await callback(context(req))).status).toBe(400);
  });
  it.each(['linear', 'gmail', 'slack'] as const)('rejects explicit partial %s grants rather than applying fallback', async (provider) => {
    const id: AutomationId = provider === 'linear' ? defaultId : provider === 'gmail' ? 'hubspot-gmail-followup' : 'github-slack-digest';
    const session = user('alice', id); const env = oauthProviders[provider].env;
    const original = session.providers[provider];
    vi.stubEnv(`${env}_CLIENT_ID`, 'operator-id'); vi.stubEnv(`${env}_CLIENT_SECRET`, 'operator-secret');
    const state = createOAuthState(provider, session.id, Date.now(), hostedPath(id)!);
    const req = request(session, undefined, `${origin}/api/private/oauth/callback?code=test-code&state=${state}`);
    req.headers.set('cookie', `pd_private_session=${session.id}; pd_oauth_state=${state}`);
    const scope = provider === 'linear' ? 'read' : provider === 'gmail' ? 'https://www.googleapis.com/auth/gmail.readonly' : 'channels:read,groups:read,chat:write';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(provider === 'slack' ? { ok: true, authed_user: { access_token: 'xoxp-new', token_type: 'user', id: 'U123', scope } } : { access_token: 'new-token', scope }))));
    expect((await callback(context(req))).headers.get('location')).toContain('oauth_access_denied');
    expect(session.providers[provider]).toBe(original);
  });
  it.each(['gmail', 'calendar', 'slack'] as const)('still rejects %s grants without authoritative granular scopes', async (provider) => {
    const id: AutomationId = provider === 'calendar' ? 'calendar-notion-prep' : provider === 'gmail' ? 'hubspot-gmail-followup' : 'github-slack-digest';
    const session = user('alice', id); const env = oauthProviders[provider].env;
    vi.stubEnv(`${env}_CLIENT_ID`, 'operator-id'); vi.stubEnv(`${env}_CLIENT_SECRET`, 'operator-secret');
    const state = createOAuthState(provider, session.id, Date.now(), hostedPath(id)!);
    const req = request(session, undefined, `${origin}/api/private/oauth/callback?code=test-code&state=${state}`);
    req.headers.set('cookie', `pd_private_session=${session.id}; pd_oauth_state=${state}`);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(provider === 'slack' ? { ok: true, authed_user: { access_token: 'xoxp-new', token_type: 'user', id: 'U123' } } : { access_token: 'new-token' }))));
    expect((await callback(context(req))).headers.get('location')).toContain('oauth_invalid_response');
  });
});

describe('backward-compatible adapter additions', () => {
  it('checks optional resource activity guards after the provider await and before requests', async () => {
    const actual = await vi.importActual<typeof import('../src/utils/automation-adapters')>('../src/utils/automation-adapters');
    let active = true;
    const fetch = vi.fn(async () => { active = false; return new Response('[]'); });
    vi.stubGlobal('fetch', fetch);
    await expect(actual.listAutomationResources('github-slack-digest', 'source', { github: 'token' }, () => { if (!active) throw new Error('expired'); })).rejects.toThrow();
    fetch.mockClear();
    await expect(actual.listAutomationResources('github-slack-digest', 'source', { github: 'token' }, () => { throw new Error('already expired'); })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([true, false])('keeps Resource return compatibility and notifies only a real final duplicate (duplicate=%s)', async (duplicate) => {
    const actual = await vi.importActual<typeof import('../src/utils/automation-adapters')>('../src/utils/automation-adapters');
    const parent = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
    const child = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
    const selection = { sourceId: 'INBOX', destinationId: parent, date: '2026-12-06' };
    const reviewed: AutomationItem = { id: '18cabc', title: 'Gmail 18cabc — Subject', marker: 'PotionDex gmail-notion-inbox: 18cabc', body: 'PotionDex gmail-notion-inbox: 18cabc\n\nReviewed content', sourceUrl: 'https://mail.google.com/mail/u/0/#all/18cabc', action: 'create' };
    const page = (id: string) => ({ object: 'page', id, archived: false, in_trash: false, parent: { type: 'page_id', page_id: parent }, properties: { title: { type: 'title', title: [{ plain_text: 'Authorized page' }] } } });
    const fetch = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = String(input); const body = init.body ? JSON.parse(String(init.body)) : undefined;
      const json = (data: unknown) => new Response(JSON.stringify(data));
      if (url.endsWith('/profile')) return json({ emailAddress: 'owner@example.com' });
      if (url.endsWith('/labels')) return json({ labels: [{ id: 'INBOX', name: 'Inbox', type: 'system' }] });
      if (url.endsWith('/search')) return json({ results: body.query ? duplicate ? [page(child)] : [] : [page(parent)], has_more: false });
      if (url.endsWith(`/pages/${parent}`)) return json(page(parent));
      if (url.endsWith(`/pages/${child}`)) return json(page(child));
      if (url.endsWith(`/blocks/${child}/children?page_size=100`)) return json({ results: [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: reviewed.marker }] } }], has_more: false });
      if (url.endsWith('/pages') && init.method === 'POST') return json(page(child));
      throw new Error('Unexpected request');
    });
    vi.stubGlobal('fetch', fetch);
    const onDuplicate = vi.fn();
    const resource = await actual.createAutomationItem('gmail-notion-inbox', selection, reviewed, { gmail: 'gmail-token', notion: 'notion-token' }, () => {}, { onDuplicate });
    expect(resource).toMatchObject({ id: child, url: `https://www.notion.so/${child.replaceAll('-', '')}` });
    expect(onDuplicate).toHaveBeenCalledTimes(duplicate ? 1 : 0);
    if (duplicate) expect(onDuplicate).toHaveBeenCalledWith(resource);
    expect(fetch.mock.calls.filter(([url, init]) => String(url).endsWith('/pages') && init?.method === 'POST')).toHaveLength(duplicate ? 0 : 1);
  });
});