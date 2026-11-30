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
    configured: {
      linear: Boolean(import.meta.env.LINEAR_CLIENT_ID && import.meta.env.LINEAR_CLIENT_SECRET),
      notion: Boolean(import.meta.env.NOTION_CLIENT_ID && import.meta.env.NOTION_CLIENT_SECRET),
      notionParentPage: Boolean(import.meta.env.NOTION_PARENT_PAGE_ID),
    },
  };
  return new Response(JSON.stringify(response), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
};
