import type { APIRoute } from 'astro';
import { clearPrivateSession } from '../../../utils/private-session';
import { isPrivateMutation, privateJson } from '../../../utils/private-http';

export const POST: APIRoute = ({ request }) => {
  if (!isPrivateMutation(request)) return privateJson({ error: 'Untrusted request origin.' }, 403);
  clearPrivateSession(request);
  const redirectBase = process.env.OAUTH_REDIRECT_BASE || new URL(request.url).origin;
  const secure = redirectBase.startsWith('https://') ? '; Secure' : '';
  const response = new Response(JSON.stringify({ disconnected: true }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  response.headers.append('Set-Cookie', `pd_private_session=; Path=/api/private; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
  return response;
};
