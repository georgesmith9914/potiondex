import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ url }) => {
  const provider = url.searchParams.get('provider');
  if (!provider || !['linear', 'notion'].includes(provider)) {
    return new Response(JSON.stringify({ error: 'Unsupported private provider' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  const redirectBase = import.meta.env.OAUTH_REDIRECT_BASE || 'http://127.0.0.1:4321';
  const redirectUri = `${redirectBase}/api/private/oauth/callback?provider=${provider}`;

  if (provider === 'linear') {
    const clientId = import.meta.env.LINEAR_CLIENT_ID;
    if (!clientId) return new Response(JSON.stringify({ error: 'Linear OAuth is not configured' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
    const authorize = new URL('https://linear.app/oauth/authorize');
    authorize.searchParams.set('client_id', clientId);
    authorize.searchParams.set('redirect_uri', redirectUri);
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set('scope', 'read,write');
    authorize.searchParams.set('prompt', 'consent');
    authorize.searchParams.set('state', crypto.randomUUID());
    const state = authorize.searchParams.get('state')!;
    const secure = redirectBase.startsWith('https://') ? '; Secure' : '';
    const response = Response.redirect(authorize.toString(), 302);
    response.headers.set('Set-Cookie', `pd_oauth_state=${encodeURIComponent(state)}; Path=/api/private/oauth; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
    return response;
  }

  const clientId = import.meta.env.NOTION_CLIENT_ID;
  if (!clientId) return new Response(JSON.stringify({ error: 'Notion OAuth is not configured' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  const authorize = new URL('https://api.notion.com/v1/oauth/authorize');
  authorize.searchParams.set('client_id', clientId);
  authorize.searchParams.set('redirect_uri', redirectUri);
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('owner', 'user');
  authorize.searchParams.set('state', crypto.randomUUID());
  const state = authorize.searchParams.get('state')!;
  const secure = redirectBase.startsWith('https://') ? '; Secure' : '';
  const response = Response.redirect(authorize.toString(), 302);
  response.headers.set('Set-Cookie', `pd_oauth_state=${encodeURIComponent(state)}; Path=/api/private/oauth; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
  return response;
};
