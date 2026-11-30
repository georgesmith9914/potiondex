import type { APIRoute } from 'astro';
import { getPrivateSession } from '../../../utils/private-session';

export const GET: APIRoute = ({ request }) => {
  const session = getPrivateSession(request);
  const response = {
    connected: {
      linear: Boolean(session?.providers.linear),
      notion: Boolean(session?.providers.notion),
    },
    expiresAt: session?.expiresAt ?? null,
    destination: session?.notionDestination ?? null,
    running: Boolean(session?.running),
    configured: {
      linear: Boolean(process.env.LINEAR_CLIENT_ID && process.env.LINEAR_CLIENT_SECRET),
      notion: Boolean(process.env.NOTION_CLIENT_ID && process.env.NOTION_CLIENT_SECRET),
    },
  };
  return new Response(JSON.stringify(response), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
};
