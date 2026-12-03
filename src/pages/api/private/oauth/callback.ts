import type { APIRoute } from 'astro';
import { consumeOAuthState, getCookie, getOAuthStateProvider, getPrivateSession, secureCookiePart, setProviderToken } from '../../../../utils/private-session';
import { OAuthExchangeError, readOAuthToken } from '../../../../utils/private-oauth-errors';

export const GET: APIRoute = async ({ request, url }) => {
  const providerHint = url.searchParams.get('provider');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const providerError = url.searchParams.get('error');
  const redirectBase = process.env.OAUTH_REDIRECT_BASE || url.origin;
  const redirect = (path: string) => new Response(null, { status: 302, headers: { Location: new URL(path, redirectBase).toString(), 'Cache-Control': 'no-store' } });

  if (providerError) {
    return redirect('/private/linear-notion?error=Authorization%20was%20not%20completed');
  }
  if (!code || !state) {
    const missing = [!code ? 'code' : null, !state ? 'state' : null].filter(Boolean).join(', ');
    return new Response(`Invalid OAuth callback: missing ${missing}. Return to PotionDex and start a fresh connection.`, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  const session = getPrivateSession(request);
  const stateCookie = getCookie(request, 'pd_oauth_state');
  // Providers may return only code/state, dropping our redirect URI's query parameters.
  // Resolve the provider exclusively from this browser session's server-held state.
  const provider = session && stateCookie === state ? getOAuthStateProvider(state, session.id) : undefined;
  if (!session || !provider || (providerHint !== null && providerHint !== provider) || !consumeOAuthState(state, provider, session.id)) {
    return new Response('OAuth state mismatch or expired session', { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  const redirectUri = `${redirectBase}/api/private/oauth/callback?provider=${provider}`;
  let token: string | undefined;

  try {
    if (provider === 'linear') {
      const clientId = process.env.LINEAR_CLIENT_ID;
      const clientSecret = process.env.LINEAR_CLIENT_SECRET;
      if (!clientId || !clientSecret) throw new OAuthExchangeError('not_configured');
      const response = await fetch('https://api.linear.app/oauth/token', {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code', code,
          redirect_uri: redirectUri,
          client_id: clientId,
          client_secret: clientSecret,
        }),
      });
      token = await readOAuthToken(response);
    } else {
      const clientId = process.env.NOTION_CLIENT_ID;
      const clientSecret = process.env.NOTION_CLIENT_SECRET;
      if (!clientId || !clientSecret) throw new OAuthExchangeError('not_configured');
      const response = await fetch('https://api.notion.com/v1/oauth/token', {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: {
          'Authorization': `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
          'Content-Type': 'application/json',
          'Notion-Version': '2022-06-28',
        },
        body: JSON.stringify({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
      });
      token = await readOAuthToken(response);
    }
  } catch (error) {
    const reason = error instanceof OAuthExchangeError ? error.reason : 'network_error';
    const status = error instanceof OAuthExchangeError && error.status ? `&status=${error.status}` : '';
    return redirect(`/private/linear-notion?connected=0&provider=${provider}&error=oauth_${reason}${status}`);
  }

  if (!token) return new Response('OAuth provider returned no access token', { status: 502, headers: { 'Cache-Control': 'no-store' } });
  if (!setProviderToken(session.id, provider, token)) {
    return new Response('Session expired or busy. Reconnect after refreshing.', { status: 409, headers: { 'Cache-Control': 'no-store' } });
  }

  const secure = secureCookiePart(redirectBase);
  const response = redirect(`/private/linear-notion?connected=1&provider=${provider}`);
  response.headers.append('Set-Cookie', `pd_private_session=${encodeURIComponent(session.id)}; Path=/api/private; HttpOnly; SameSite=Lax; Max-Age=1200${secure}`);
  response.headers.append('Set-Cookie', `pd_oauth_state=; Path=/api/private/oauth; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
  response.headers.set('Cache-Control', 'no-store');
  return response;
};
