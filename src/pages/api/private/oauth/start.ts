import type { APIRoute } from 'astro';
import { createOAuthState, getOrCreatePrivateSession, secureCookiePart } from '../../../../utils/private-session';

export const GET: APIRoute = ({ request, url }) => {
  const provider = url.searchParams.get('provider');
  if (!provider || !['linear', 'notion'].includes(provider)) {
    return new Response(JSON.stringify({ error: 'Unsupported private provider' }), { status: 400, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }

  const redirectBase = process.env.OAUTH_REDIRECT_BASE || url.origin;
  const redirectUri = `${redirectBase}/api/private/oauth/callback?provider=${provider}`;
  const secure = secureCookiePart(redirectBase);

  let authorize: URL;
  if (provider === 'linear') {
    const clientId = process.env.LINEAR_CLIENT_ID;
    if (!clientId) return new Response(JSON.stringify({ error: 'Linear OAuth is not configured' }), { status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    authorize = new URL('https://linear.app/oauth/authorize');
    authorize.searchParams.set('client_id', clientId);
    authorize.searchParams.set('scope', 'read');
  } else {
    const clientId = process.env.NOTION_CLIENT_ID;
    if (!clientId) return new Response(JSON.stringify({ error: 'Notion OAuth is not configured' }), { status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    authorize = new URL('https://api.notion.com/v1/oauth/authorize');
    authorize.searchParams.set('client_id', clientId);
    authorize.searchParams.set('owner', 'user');
  }

  let session: ReturnType<typeof getOrCreatePrivateSession>;
  let state: string;
  try {
    session = getOrCreatePrivateSession(request);
    if (session.running) return new Response('A sync is already running.', { status: 409, headers: { 'Cache-Control': 'no-store' } });
    state = createOAuthState(provider as 'linear' | 'notion', session.id);
  } catch {
    return new Response('Private connections are busy. Please try again later.', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  authorize.searchParams.set('redirect_uri', redirectUri);
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('state', state);
  const response = new Response(null, { status: 302, headers: { Location: authorize.toString() } });
  response.headers.append('Set-Cookie', `pd_private_session=${encodeURIComponent(session.id)}; Path=/api/private; HttpOnly; SameSite=Lax; Max-Age=1200${secure}`);
  response.headers.append('Set-Cookie', `pd_oauth_state=${encodeURIComponent(state)}; Path=/api/private/oauth; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
  response.headers.set('Cache-Control', 'no-store');
  return response;
};
