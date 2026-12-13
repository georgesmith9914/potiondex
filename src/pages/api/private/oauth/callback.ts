import type { APIRoute } from 'astro';
import { consumeOAuthState, getCookie, getOAuthStateProvider, getOAuthStateReturnTo, getOAuthStateRequestedScopes, getOAuthStateVerifier, getPrivateSession, secureCookiePart, setProviderToken } from '../../../../utils/private-session';
import { oauthProviders, OAuthExchangeError, readOAuthGrant } from '../../../../utils/private-oauth-errors';

export const GET: APIRoute = async ({ request, url }) => {
  if (['provider', 'code', 'state', 'error', 'iss', 'status'].some((key) => url.searchParams.getAll(key).length > 1)) return new Response('Ambiguous OAuth callback', { status: 400, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  const providerHint = url.searchParams.get('provider');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const providerError = url.searchParams.get('error');
  let redirectBase: string;
  try {
    const base = new URL(process.env.OAUTH_REDIRECT_BASE || url.origin);
    if (!['https:', 'http:'].includes(base.protocol) || (base.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) || base.username || base.password || base.search || base.hash || base.pathname !== '/') throw new Error();
    redirectBase = base.origin;
  } catch {
    return new Response('OAuth redirect origin is not configured correctly.', { status: 503, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  }
  const redirect = (path: string) => new Response(null, { status: 302, headers: { Location: new URL(path, redirectBase).toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });

  if ((!code && !providerError) || !state) {
    const missing = [!code ? 'code' : null, !state ? 'state' : null].filter(Boolean).join(', ');
    return new Response(`Invalid OAuth callback: missing ${missing}. Return to PotionDex and start a fresh connection.`, { status: 400, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  }

  const session = getPrivateSession(request);
  const stateCookie = getCookie(request, 'pd_oauth_state');
  // Providers may return only code/state, dropping our redirect URI's query parameters.
  // Resolve the provider exclusively from this browser session's server-held state.
  const provider = session && stateCookie === state ? getOAuthStateProvider(state, session.id) : undefined;
  const returnTo = session && provider ? getOAuthStateReturnTo(state, session.id) : undefined;
  const requestedScopes = session && provider ? getOAuthStateRequestedScopes(state, session.id) : undefined;
  const verifier = session && provider ? getOAuthStateVerifier(state, provider, session.id) : undefined;
  if (!session || !provider || !returnTo || !requestedScopes || (providerHint !== null && providerHint !== provider) || !consumeOAuthState(state, provider, session.id)) {
    return new Response('OAuth state mismatch or expired session', { status: 400, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  }

  const secure = secureCookiePart(redirectBase);
  const finish = (query: string) => {
    const response = redirect(`${returnTo}?${query}`);
    response.headers.append('Set-Cookie', `pd_oauth_state=; Path=/api/private/oauth; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
    return response;
  };
  if (provider === 'monday' && url.searchParams.get('iss') !== 'https://auth.monday.com') return finish(`connected=0&provider=${provider}&error=oauth_invalid_response`);
  if (providerError) return finish(`connected=0&provider=${provider}&error=oauth_access_denied`);

  const redirectUri = `${redirectBase}/api/private/oauth/callback?provider=${provider}`;
  let grant: Awaited<ReturnType<typeof readOAuthGrant>>;
  // Conservative expiry origin: exchange start, not completion after additional verification.
  const exchangeStartedAt = Date.now();

  try {
    if (provider === 'monday' && (url.searchParams.get('iss') !== 'https://auth.monday.com' || url.searchParams.get('status') !== 'success')) throw new OAuthExchangeError('invalid_response');
    if (['asana', 'monday'].includes(provider) && !verifier) throw new OAuthExchangeError('invalid_grant');
    const config = oauthProviders[provider];
    const clientId = process.env[`${config.env}_CLIENT_ID`];
    const clientSecret = process.env[`${config.env}_CLIENT_SECRET`];
    if (!clientId || !clientSecret) throw new OAuthExchangeError('not_configured');
    const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
    let body: URLSearchParams | string = new URLSearchParams({
      grant_type: 'authorization_code', code: code!, redirect_uri: redirectUri,
      client_id: clientId, client_secret: clientSecret,
      ...(verifier ? { code_verifier: verifier } : {}),
    });
    if (provider === 'notion') {
      headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
      headers['Content-Type'] = 'application/json';
      headers['Notion-Version'] = '2022-06-28';
      body = JSON.stringify({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
    }
    const response = await fetch(config.token, { method: 'POST', signal: AbortSignal.timeout(15_000), redirect: 'error', headers, body });
    grant = await readOAuthGrant(response, provider);
    if (provider === 'asana') {
      // Asana's documented code exchange may omit scope. Confirm the actual
      // active grant rather than assuming consent from the authorization URL.
      const info = await fetch('https://app.asana.com/-/token_info', {
        method: 'POST', signal: AbortSignal.timeout(15_000), redirect: 'error',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ token: grant.token }),
      });
      const data: unknown = await info.json().catch(() => null);
      if (!info.ok || !data || typeof data !== 'object' || Array.isArray(data)) throw new OAuthExchangeError('invalid_response');
      const record = data as Record<string, unknown>;
      if (Object.hasOwn(record, 'error') || record.active !== true || record.token_type !== 'bearer' || record.client_id !== clientId || typeof record.scope !== 'string' || typeof record.expires_in !== 'number' || !Number.isSafeInteger(record.expires_in) || record.expires_in <= 0) throw new OAuthExchangeError('invalid_response');
      grant.scopes = record.scope.split(/[\s,]+/).filter(Boolean);
      grant.expiresIn = Math.min(grant.expiresIn ?? 0, record.expires_in);
    }
    const requiredScopes = requestedScopes;
    // Google granular consent and Slack optional scopes must not mark a partial grant ready.
    if ((provider === 'gmail' || provider === 'calendar' || provider === 'slack' || provider === 'monday') && !grant.scopes) throw new OAuthExchangeError('invalid_response');
    if (['asana', 'monday'].includes(provider) && !grant.expiresIn) throw new OAuthExchangeError('invalid_response');
    if (grant.scopes && !requiredScopes.every((scope) => grant.scopes!.includes(scope))) throw new OAuthExchangeError('access_denied');
    // Linear/GitHub/HubSpot can omit scope on a successful exchange. Only the
    // scopes sealed in this one-use server state may supply that missing metadata.
    grant.scopes ??= requiredScopes;
    if (provider === 'slack') {
      const identity = await fetch('https://slack.com/api/auth.test', {
        method: 'POST', signal: AbortSignal.timeout(15_000), redirect: 'error',
        headers: { Authorization: `Bearer ${grant.token}` },
      });
      const data: unknown = await identity.json().catch(() => null);
      if (!identity.ok || !data || typeof data !== 'object' || Array.isArray(data)) throw new OAuthExchangeError('invalid_response');
      const record = data as Record<string, unknown>;
      if (record.ok !== true || Object.hasOwn(record, 'error') || record.bot_id || record.user_id !== grant.userId || typeof record.user !== 'string' || !record.user.trim()) throw new OAuthExchangeError('invalid_response');
    }
  } catch (error) {
    const reason = error instanceof OAuthExchangeError ? error.reason : 'network_error';
    const status = error instanceof OAuthExchangeError && error.status && error.status >= 400 && error.status <= 599 ? `&status=${error.status}` : '';
    return finish(`connected=0&provider=${provider}&error=oauth_${reason}${status}`);
  }

  const now = Date.now();
  const expiresAt = grant.expiresIn === undefined ? undefined : exchangeStartedAt + grant.expiresIn * 1000;
  if (!setProviderToken(session.id, provider, grant.token, now, { expiresAt, scopes: grant.scopes })) {
    return new Response('Session expired or busy. Reconnect after refreshing.', { status: 409, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': `pd_oauth_state=; Path=/api/private/oauth; HttpOnly; SameSite=Lax; Max-Age=0${secure}` } });
  }

  const response = finish(`connected=1&provider=${provider}`);
  response.headers.append('Set-Cookie', `pd_private_session=${encodeURIComponent(session.id)}; Path=/api/private; HttpOnly; SameSite=Lax; Max-Age=1200${secure}`);
  response.headers.set('Cache-Control', 'no-store');
  return response;
};
