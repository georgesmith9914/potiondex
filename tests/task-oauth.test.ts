import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as start } from '../src/pages/api/private/oauth/start';
import { GET as callback } from '../src/pages/api/private/oauth/callback';
import { getPrivateOAuthScopes, oauthProviders, readOAuthGrant } from '../src/utils/private-oauth-errors';
import { clearPrivateSession, consumeOAuthState, createOAuthState, getOAuthStateChallenge, getOAuthStateProvider, getOAuthStateRequestedScopes, getOAuthStateReturnTo, getOAuthStateVerifier, getOrCreatePrivateSession, getPrivateSession, purgeExpiredPrivateMemory } from '../src/utils/private-session';
import type { PrivateSession } from '../src/utils/private-session';

const origin = 'https://potiondex.test';
const providers = ['asana', 'monday'] as const;
type Provider = typeof providers[number];
const potion = (provider: Provider) => provider === 'asana' ? 'gmail-asana-tasks' : 'gmail-monday-items';
const path = (provider: Provider) => `/private/brew/${potion(provider)}`;
const scopes = (provider: Provider) => getPrivateOAuthScopes(provider, path(provider));
const sessions: PrivateSession[] = [];
function request(session?: PrivateSession, suffix = '/api/private/status', state?: string) {
  return new Request(`${origin}${suffix}`, { headers: { ...(session ? { cookie: `pd_private_session=${session.id}${state ? `; pd_oauth_state=${state}` : ''}` } : {}) } });
}
const context = (req: Request) => ({ request: req, url: new URL(req.url) }) as Parameters<typeof callback>[0];
function user() { const session = getOrCreatePrivateSession(request()); sessions.push(session); return session; }
function pending(provider: Provider, session = user()) {
  const state = createOAuthState(provider, session.id, Date.now(), path(provider));
  return { session, state, verifier: getOAuthStateVerifier(state, provider, session.id)! };
}
function finish(provider: Provider, flow: { session: PrivateSession; state: string; verifier: string }, params: Record<string, string> = {}) {
  const query = new URLSearchParams({ provider, code: 'one-use-code', state: flow.state, ...(provider === 'monday' ? { iss: 'https://auth.monday.com', status: 'success', region: 'use1' } : {}), ...params });
  return callback(context(request(flow.session, `/api/private/oauth/callback?${query}`, flow.state)));
}
function network(provider: Provider, grantPatch: Record<string, unknown> = {}, infoPatch: Record<string, unknown> = {}, during?: () => void) {
  const calls: Array<{ url: string; init: RequestInit; body: URLSearchParams }> = [];
  const fetcher = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input); const body = new URLSearchParams(init.body as URLSearchParams); calls.push({ url, init, body });
    expect(init.redirect).toBe('error'); expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('content-type')).toBe('application/x-www-form-urlencoded');
    let data: unknown;
    if (url === oauthProviders[provider].token) {
      expect(body.get('grant_type')).toBe('authorization_code');
      expect(body.get('client_id')).toBe('operator-id'); expect(body.get('client_secret')).toBe('operator-secret');
      expect(body.get('redirect_uri')).toBe(`${origin}/api/private/oauth/callback?provider=${provider}`);
      expect(body.has('refresh_token')).toBe(false);
      data = { access_token: `access-${provider}`, token_type: 'Bearer', expires_in: 3600, ...(provider === 'monday' ? { scope: scopes(provider).join(' ') } : {}), refresh_token: 'NEVER-RETAIN-REFRESH', region: 'http://127.0.0.1/steal', ...grantPatch };
    } else {
      expect(provider).toBe('asana'); expect(url).toBe('https://app.asana.com/-/token_info');
      expect(body.toString()).toBe('token=access-asana');
      data = { active: true, client_id: 'operator-id', token_type: 'bearer', expires_in: 3500, scope: scopes(provider).join(' '), ...infoPatch };
    }
    during?.();
    return new Response(JSON.stringify(data));
  });
  vi.stubGlobal('fetch', fetcher); return { calls, fetcher };
}
beforeEach(() => {
  vi.stubEnv('OAUTH_REDIRECT_BASE', origin);
  for (const prefix of ['ASANA', 'MONDAY']) { vi.stubEnv(`${prefix}_CLIENT_ID`, 'operator-id'); vi.stubEnv(`${prefix}_CLIENT_SECRET`, 'operator-secret'); }
});
afterEach(() => {
  sessions.splice(0).forEach((session) => clearPrivateSession(request(session)));
  vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe.each(providers)('%s session-only OAuth contract', (provider) => {
  it('uses independently specified documented scopes without unnecessary user identity access', () => {
    expect(scopes(provider)).toEqual(provider === 'asana' ? ['workspaces:read', 'teams:read', 'projects:read', 'tasks:read', 'tasks:write'] : ['account:read', 'boards:read', 'boards:write']);
  });
  it('does not redirect to authorization with half-configured operator credentials', async () => {
    vi.stubEnv(`${provider.toUpperCase()}_CLIENT_SECRET`, '');
    const response = await start(context(request(undefined, `/api/private/oauth/start?provider=${provider}&potion=${potion(provider)}`)));
    expect(response.status).toBe(503); expect(response.headers.has('location')).toBe(false);
  });
  it.each([undefined, 'user', 'MAC'])('rejects undocumented access token type %s', async (token_type) => {
    const flow = pending(provider); network(provider, { token_type });
    expect((await finish(provider, flow)).headers.get('location')).toContain('oauth_invalid_response'); expect(flow.session.providers[provider]).toBeUndefined();
  });
  it('starts at the fixed official authorization endpoint with sealed minimal scopes and server-only S256 verifier', async () => {
    const session = user();
    const response = await start(context(request(session, `/api/private/oauth/start?provider=${provider}&potion=${potion(provider)}&returnTo=https://evil.test&scope=admin`)));
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('location')!); const state = location.searchParams.get('state')!;
    expect(`${location.origin}${location.pathname}`).toBe(oauthProviders[provider].authorize);
    expect(location.searchParams.get('scope')).toBe(scopes(provider).join(' '));
    expect(location.searchParams.get('redirect_uri')).toBe(`${origin}/api/private/oauth/callback?provider=${provider}`);
    const verifier = getOAuthStateVerifier(state, provider, session.id)!;
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(location.searchParams.get('code_challenge')).toBe(createHash('sha256').update(verifier).digest('base64url'));
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(response.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
    expect(response.headers.get('set-cookie')).not.toContain(verifier); expect(location.href).not.toContain(verifier);
    expect(location.href).not.toContain('operator-secret'); expect(response.headers.get('cache-control')).toBe('no-store');
  });
  it('exchanges the matching one-use verifier, stores only expiring access metadata in this session, and ignores callback destinations/regions', async () => {
    const flow = pending(provider); const bob = user(); const net = network(provider);
    const response = await finish(provider, flow, { returnTo: 'https://evil.test', region: 'http://169.254.169.254/steal', scope: 'admin' });
    expect(response.headers.get('location')).toBe(`${origin}${path(provider)}?connected=1&provider=${provider}`);
    expect(flow.session.providers[provider]).toBe(`access-${provider}`); expect(bob.providers[provider]).toBeUndefined();
    expect(flow.session.providerScopes?.[provider]).toEqual(scopes(provider));
    expect(flow.session.providerExpiresAt?.[provider]).toBeGreaterThan(Date.now());
    expect(JSON.stringify(flow.session)).not.toMatch(/NEVER-RETAIN|refresh_token|one-use-code|operator-secret/);
    expect(net.calls[0].body.get('code_verifier')).toBe(flow.verifier);
    expect(getOAuthStateVerifier(flow.state, provider, flow.session.id)).toBeUndefined();
    expect((await finish(provider, flow)).status).toBe(400);
    expect(net.calls).toHaveLength(provider === 'asana' ? 2 : 1);
  });
  it('binds state and verifier to the initiating browser, without consuming another user’s state', async () => {
    const alice = pending(provider); const bob = user(); const net = network(provider);
    expect(getOAuthStateVerifier(alice.state, provider, bob.id)).toBeUndefined();
    const response = await finish(provider, { ...alice, session: bob });
    expect(response.status).toBe(400); expect(net.calls).toHaveLength(0);
    expect(getOAuthStateVerifier(alice.state, provider, alice.session.id)).toBe(alice.verifier);
    expect((await finish(provider, alice)).headers.get('location')).toContain('connected=1');
  });
  it.each(['missing-cookie', 'conflicting-provider', 'expired-state', 'expired-session', 'disconnected'])('rejects %s before exchange', async (kind) => {
    const flow = pending(provider); const net = network(provider);
    if (kind === 'expired-state') purgeExpiredPrivateMemory(Date.now() + 10 * 60_000 + 1);
    if (kind === 'expired-session') flow.session.expiresAt = Date.now() - 1;
    if (kind === 'disconnected') clearPrivateSession(request(flow.session));
    const query = new URLSearchParams({ code: 'secret-code', state: flow.state, provider: kind === 'conflicting-provider' ? 'gmail' : provider, ...(provider === 'monday' ? { iss: 'https://auth.monday.com', status: 'success' } : {}) });
    const req = request(flow.session, `/api/private/oauth/callback?${query}`, kind === 'missing-cookie' ? undefined : flow.state);
    const response = await callback(context(req)); expect(response.status).toBe(400); expect(await response.text()).not.toContain('secret-code'); expect(net.calls).toHaveLength(0);
  });
  it('invalidates an older verifier on restart and consumes a failed exchange without retry', async () => {
    const old = pending(provider); const fresh = pending(provider, old.session);
    expect(fresh.verifier).not.toBe(old.verifier); expect(getOAuthStateChallenge(old.state, provider, old.session.id)).toBeUndefined();
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'private raw error secret-token' }), { status: 400 })); vi.stubGlobal('fetch', fetcher);
    const response = await finish(provider, fresh); expect(response.headers.get('location')).toContain('oauth_invalid_grant'); expect(response.headers.get('location')).not.toMatch(/raw|secret-token/);
    expect((await finish(provider, fresh)).status).toBe(400); expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each([undefined, 0, -1, 0.5, 'not-a-number'])('rejects missing/invalid expiry %s', async (expires_in) => {
    const flow = pending(provider); network(provider, { expires_in });
    expect((await finish(provider, flow)).headers.get('location')).toContain('connected=0'); expect(flow.session.providers[provider]).toBeUndefined();
  });
  it('does not resurrect a session disconnected during token exchange', async () => {
    const flow = pending(provider); network(provider, {}, {}, () => clearPrivateSession(request(flow.session)));
    const response = await finish(provider, flow); expect(response.status).toBe(409); expect(getPrivateSession(request(flow.session))).toBeUndefined();
  });
  it('expires credentials and erases their metadata without using a refresh token', async () => {
    vi.useFakeTimers(); const flow = pending(provider); const net = network(provider);
    await finish(provider, flow); purgeExpiredPrivateMemory(Date.now() + 3600_001);
    expect(flow.session.providers).toEqual({}); expect(getPrivateSession(request(flow.session))).toBeUndefined();
    expect(net.calls).toHaveLength(provider === 'asana' ? 2 : 1);
  });
  it('rejects unauthorized external return paths and nonexistent session state', () => {
    const session = user();
    expect(() => createOAuthState(provider, session.id, Date.now(), 'https://evil.test')).toThrow();
    expect(() => createOAuthState(provider, 'nonexistent', Date.now(), path(provider))).toThrow();
  });
  it('requires the state cookie, but supports providers dropping the provider query hint', async () => {
    const flow = pending(provider); network(provider);
    const params = new URLSearchParams({ code: 'code', state: flow.state, ...(provider === 'monday' ? { iss: 'https://auth.monday.com', status: 'success' } : {}) });
    expect((await callback(context(request(flow.session, `/api/private/oauth/callback?${params}`, flow.state)))).headers.get('location')).toContain('connected=1');
  });
});

describe.each(providers)('Slack intake OAuth → %s', (provider) => {
  const id = provider === 'asana' ? 'slack-asana-intake' : 'slack-monday-intake';
  const returnTo = `/private/brew/${id}`;
  it('seals unchanged destination scopes and S256 PKCE to the new route, ignoring callback escalation', async () => {
    const session = user();
    const response = await start(context(request(session, `/api/private/oauth/start?provider=${provider}&potion=${id}&scope=admin&returnTo=https://evil.test`)));
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('location')!); const state = location.searchParams.get('state')!;
    expect(location.searchParams.get('scope')).toBe(scopes(provider).join(' '));
    expect(getOAuthStateRequestedScopes(state, session.id)).toEqual(scopes(provider));
    expect(getOAuthStateReturnTo(state, session.id)).toBe(returnTo);
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    const net = network(provider);
    const flow = { session, state, verifier: getOAuthStateVerifier(state, provider, session.id)! };
    const callback = await finish(provider, flow, { potion: 'hubspot-gmail-followup', scope: 'admin', returnTo: 'https://evil.test' });
    expect(callback.headers.get('location')).toBe(`${origin}${returnTo}?connected=1&provider=${provider}`);
    expect(session.providerScopes?.[provider]).toEqual(scopes(provider));
    expect(net.calls[0].body.get('code_verifier')).toBe(flow.verifier);
    expect((await finish(provider, flow)).status).toBe(400);
  });
  it.each([undefined, []])('does not infer destination readiness from a missing/partial grant %j', async (scope) => {
    const session = user(); const state = createOAuthState(provider, session.id, Date.now(), returnTo);
    const flow = { session, state, verifier: getOAuthStateVerifier(state, provider, session.id)! };
    network(provider, provider === 'monday' ? { scope } : {}, provider === 'asana' ? { scope: scope?.join(' ') } : {});
    expect((await finish(provider, flow)).headers.get('location')).toContain('connected=0');
    expect(flow.session.providers[provider]).toBeUndefined();
  });
  it('uses only sealed Slack user read scopes, rejects missing users:read, and never requests chat:write', async () => {
    vi.stubEnv('SLACK_CLIENT_ID', 'operator-id'); vi.stubEnv('SLACK_CLIENT_SECRET', 'operator-secret');
    const expected = ['channels:read', 'groups:read', 'channels:history', 'groups:history', 'users:read'];
    const session = user();
    const response = await start(context(request(session, `/api/private/oauth/start?provider=slack&potion=${id}&scope=chat:write`)));
    const location = new URL(response.headers.get('location')!); const state = location.searchParams.get('state')!;
    expect(location.searchParams.has('scope')).toBe(false); expect(location.searchParams.get('user_scope')).toBe(expected.join(','));
    expect(getOAuthStateRequestedScopes(state, session.id)).toEqual(expected);
    expect(getOAuthStateReturnTo(state, session.id)).toBe(returnTo);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, authed_user: { id: 'U123', token_type: 'user', access_token: 'xoxp-user', scope: expected.slice(0, -1).join(',') } }))));
    const query = new URLSearchParams({ provider: 'slack', code: 'code', state, scope: expected.join(',') });
    const result = await callback(context(request(session, `/api/private/oauth/callback?${query}`, state)));
    expect(result.headers.get('location')).toBe(`${origin}${returnTo}?connected=0&provider=slack&error=oauth_access_denied`);
    expect(session.providers.slack).toBeUndefined();
  });
});

describe('monday OAuth 2.1 issuer and explicit grants', () => {
  it.each(['https://evil.test', 'http://auth.monday.com', 'https://auth.monday.com/', '', 'https://tenant.monday.com'])('rejects issuer %s without using it as a network target', async (iss) => {
    const flow = pending('monday'); const net = network('monday');
    expect((await finish('monday', flow, { iss })).headers.get('location')).toContain('oauth_invalid_response'); expect(net.calls).toHaveLength(0);
    expect(getOAuthStateProvider(flow.state, flow.session.id)).toBeUndefined();
  });
  it.each([undefined, '', 'boards:read', ['boards:read'], 123])('rejects missing/insufficient scopes %j', async (scope) => {
    const flow = pending('monday'); network('monday', { scope });
    expect((await finish('monday', flow)).headers.get('location')).toContain('connected=0'); expect(flow.session.providers.monday).toBeUndefined();
  });
  it('rejects non-success status and issuer-spoofed denial without exchanging', async () => {
    const net = network('monday');
    expect((await finish('monday', pending('monday'), { status: 'failed' })).headers.get('location')).toContain('connected=0');
    expect((await finish('monday', pending('monday'), { error: 'access_denied', iss: 'https://evil.test' })).headers.get('location')).toContain('oauth_invalid_response'); expect(net.calls).toHaveLength(0);
  });
});

describe('Asana actual grant introspection', () => {
  it.each([{ active: false }, { scope: 'tasks:read' }, { scope: undefined }, { client_id: 'another-app' }, { token_type: 'refresh' }, { expires_in: 0 }, { expires_in: undefined }, { error: 'invalid_grant' }])('rejects inactive/missing scoped or foreign introspection metadata %j', async (patch) => {
    const flow = pending('asana'); const net = network('asana', {}, patch);
    expect((await finish('asana', flow)).headers.get('location')).toContain('connected=0'); expect(flow.session.providers.asana).toBeUndefined(); expect(net.calls).toHaveLength(2);
  });
  it('caps access expiry at the earlier introspection/exchange lifetime', async () => {
    const flow = pending('asana'); network('asana', { expires_in: 30 }); const before = Date.now(); await finish('asana', flow);
    expect(flow.session.providerExpiresAt!.asana).toBeLessThanOrEqual(Date.now() + 30_000); expect(flow.session.providerExpiresAt!.asana).toBeGreaterThanOrEqual(before + 30_000);
  });
});

describe('OAuth response and redirect boundaries', () => {
  it('projects out refresh and arbitrary provider metadata', async () => {
    expect(await readOAuthGrant(new Response(JSON.stringify({ access_token: 'access', expires_in: 60, token_type: 'Bearer', scope: 'boards:read', refresh_token: 'SECRET', error_description: 'SECRET' })), 'monday')).toEqual({ token: 'access', expiresIn: 60, scopes: ['boards:read'] });
  });
  it.each(['http://public.example', 'https://user:pass@example.test', 'https://example.test/other', 'javascript:alert(1)', 'https://example.test/?next=evil'])('rejects insecure or malformed operator redirect base %s', async (base) => {
    vi.stubEnv('OAUTH_REDIRECT_BASE', base); const flow = pending('monday'); const net = network('monday');
    expect((await start(context(request(flow.session, '/api/private/oauth/start?provider=monday&potion=gmail-monday-items')))).status).toBe(503);
    expect((await finish('monday', flow)).status).toBe(503); expect(net.calls).toHaveLength(0);
  });
  it.each(['code', 'state', 'provider', 'iss', 'status'])('rejects ambiguous repeated %s callback values', async (key) => {
    const flow = pending('monday'); const net = network('monday');
    const params = new URLSearchParams({ code: 'code', state: flow.state, provider: 'monday', iss: 'https://auth.monday.com', status: 'success' }); params.append(key, 'other');
    expect((await callback(context(request(flow.session, `/api/private/oauth/callback?${params}`, flow.state)))).status).toBe(400); expect(net.calls).toHaveLength(0);
  });
  it('consumes PKCE state once, only for the matching provider/session', () => {
    const flow = pending('monday'); const bob = user();
    expect(consumeOAuthState(flow.state, 'asana', flow.session.id)).toBe(false); expect(consumeOAuthState(flow.state, 'monday', bob.id)).toBe(false);
    expect(consumeOAuthState(flow.state, 'monday', flow.session.id)).toBe(true); expect(consumeOAuthState(flow.state, 'monday', flow.session.id)).toBe(false);
    expect(getOAuthStateVerifier(flow.state, 'monday', flow.session.id)).toBeUndefined();
  });
});