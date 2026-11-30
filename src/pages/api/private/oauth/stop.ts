import type { APIRoute } from 'astro';
import { clearPrivateSession } from '../../../../utils/private-session';

export const POST: APIRoute = ({ request }) => {
  clearPrivateSession(request);
  const redirectBase = import.meta.env.OAUTH_REDIRECT_BASE || 'http://127.0.0.1:4321';
  const secure = redirectBase.startsWith('https://') ? '; Secure' : '';
  const response = new Response(JSON.stringify({ disconnected: true }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  response.headers.append('Set-Cookie', `pd_private_session=; Path=/api/private; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
  response.headers.append('Set-Cookie', `pd_oauth_state=; Path=/api/private/oauth; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
  return response;
};
