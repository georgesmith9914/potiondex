import type { APIRoute } from 'astro';

function getCookie(request: Request, name: string) {
  const cookie = request.headers.get('cookie') ?? '';
  return cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
}

export const GET: APIRoute = async ({ request, url }) => {
  const provider = url.searchParams.get('provider');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');

  if (error) {
    return Response.redirect(`/private/linear-notion?connected=0&provider=${encodeURIComponent(provider ?? '')}&error=${encodeURIComponent(error)}`, 302);
  }
  if (!provider || !['linear', 'notion'].includes(provider) || !code) {
    return new Response('Invalid OAuth callback', { status: 400 });
  }

  const expectedState = getCookie(request, 'pd_oauth_state');
  if (!expectedState || !state || state !== expectedState) {
    return new Response('OAuth state mismatch', { status: 400 });
  }

  const redirectBase = import.meta.env.OAUTH_REDIRECT_BASE || 'http://127.0.0.1:4321';
  const redirectUri = `${redirectBase}/api/private/oauth/callback?provider=${provider}`;

  let token: string | undefined;
  try {
    if (provider === 'linear') {
      const clientId = import.meta.env.LINEAR_CLIENT_ID;
      const clientSecret = import.meta.env.LINEAR_CLIENT_SECRET;
      if (!clientId || !clientSecret) throw new Error('Linear OAuth is not configured');
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
      });
      const response = await fetch('https://api.linear.app/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
      if (!response.ok) throw new Error(`Linear token exchange failed: ${response.status}`);
      token = (await response.json() as { access_token?: string }).access_token;
    } else {
      const clientId = import.meta.env.NOTION_CLIENT_ID;
      const clientSecret = import.meta.env.NOTION_CLIENT_SECRET;
      if (!clientId || !clientSecret) throw new Error('Notion OAuth is not configured');
      const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
      const response = await fetch('https://api.notion.com/v1/oauth/token', {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${basic}`,
          'Content-Type': 'application/json',
          'Notion-Version': '2022-06-28',
        },
        body: JSON.stringify({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
      });
      if (!response.ok) throw new Error(`Notion token exchange failed: ${response.status}`);
      token = (await response.json() as { access_token?: string }).access_token;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'OAuth exchange failed';
    return Response.redirect(`/private/linear-notion?connected=0&provider=${provider}&error=${encodeURIComponent(message)}`, 302);
  }

  if (!token) return new Response('OAuth provider returned no access token', { status: 502 });

  const secure = redirectBase.startsWith('https://') ? '; Secure' : '';
  const response = Response.redirect(`/private/linear-notion?connected=1&provider=${provider}`, 302);
  response.headers.append('Set-Cookie', `pd_${provider}_token=${encodeURIComponent(token)}; Path=/api/private; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
  response.headers.append('Set-Cookie', `pd_oauth_state=; Path=/api/private/oauth; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
  return response;
};
