import type { APIRoute } from 'astro';
import { createOAuthState, getOrCreatePrivateSession, getOAuthStateChallenge, secureCookiePart } from '../../../../utils/private-session';
import { getAutomation, hostedPath } from '../../../../utils/automation-catalog';
import { getPrivateOAuthScopes, isPrivateProvider, oauthProviders } from '../../../../utils/private-oauth-errors';

export const GET: APIRoute = ({ request, url }) => {
  if (['provider', 'potion'].some((key) => url.searchParams.getAll(key).length > 1)) return new Response('Ambiguous OAuth request', { status: 400, headers: { 'Cache-Control': 'no-store' } });
  const provider = url.searchParams.get('provider');
  if (!isPrivateProvider(provider)) {
    return new Response(JSON.stringify({ error: 'Unsupported private provider' }), { status: 400, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }

  const potion = url.searchParams.get('potion');
  const automation = potion === null ? undefined : getAutomation(potion);
  const legacy = potion === null || potion === 'linear-notion-inbox';
  if (legacy ? !['linear', 'notion'].includes(provider)
    : !automation || (automation.sourceProvider !== provider && automation.destinationProvider !== provider)) {
    return new Response(JSON.stringify({ error: 'Choose a valid potion and one of its ingredients' }), { status: 400, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }
  const returnTo = hostedPath(potion ?? 'linear-notion-inbox')!;
  let redirectBase: string;
  try {
    const base = new URL(process.env.OAUTH_REDIRECT_BASE || url.origin);
    if (!['https:', 'http:'].includes(base.protocol) || (base.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) || base.username || base.password || base.search || base.hash || base.pathname !== '/') throw new Error();
    redirectBase = base.origin;
  } catch {
    return new Response('OAuth redirect origin is not configured correctly.', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const redirectUri = `${redirectBase}/api/private/oauth/callback?provider=${provider}`;
  const secure = secureCookiePart(redirectBase);

  const config = oauthProviders[provider];
  const clientId = process.env[`${config.env}_CLIENT_ID`];
  if (!clientId || (['asana', 'monday'].includes(provider) && !process.env[`${config.env}_CLIENT_SECRET`])) return new Response(JSON.stringify({ error: `${config.name} OAuth is not configured` }), { status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  const authorize = new URL(config.authorize);
  authorize.searchParams.set('client_id', clientId);
  const scopes = getPrivateOAuthScopes(provider, returnTo);
  if (provider === 'notion') {
    authorize.searchParams.set('owner', 'user');
  } else {
    authorize.searchParams.set(provider === 'slack' ? 'user_scope' : 'scope', scopes.join(provider === 'linear' || provider === 'slack' ? ',' : ' '));
  }
  if (provider === 'calendar' || provider === 'gmail') {
    authorize.searchParams.set('access_type', 'online');
    authorize.searchParams.set('include_granted_scopes', 'false');
    authorize.searchParams.set('prompt', 'consent');
  }

  let session: ReturnType<typeof getOrCreatePrivateSession>;
  let state: string;
  try {
    session = getOrCreatePrivateSession(request);
    if (session.running) return new Response('A sync is already running.', { status: 409, headers: { 'Cache-Control': 'no-store' } });
    state = createOAuthState(provider, session.id, Date.now(), returnTo);
  } catch {
    return new Response('Private connections are busy. Please try again later.', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  authorize.searchParams.set('redirect_uri', redirectUri);
  const challenge = getOAuthStateChallenge(state, provider, session.id);
  if (challenge) {
    authorize.searchParams.set('code_challenge', challenge);
    authorize.searchParams.set('code_challenge_method', 'S256');
  }
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('state', state);
  const response = new Response(null, { status: 302, headers: { Location: authorize.toString() } });
  response.headers.append('Set-Cookie', `pd_private_session=${encodeURIComponent(session.id)}; Path=/api/private; HttpOnly; SameSite=Lax; Max-Age=1200${secure}`);
  response.headers.append('Set-Cookie', `pd_oauth_state=${encodeURIComponent(state)}; Path=/api/private/oauth; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
};
