import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getPrivateSession } from '../../../utils/private-session';
import { isPrivateMutation, privateJson } from '../../../utils/private-http';
import { notionDestination, notionRequest, pageIdSchema, verifyNotionDestination } from '../../../utils/private-notion';

export const GET: APIRoute = async ({ request, url }) => {
  const token = getPrivateSession(request)?.providers.notion;
  if (!token) return privateJson({ error: 'Connect your Notion account first.' }, 401);
  const query = url.searchParams.get('query') ?? '';
  const cursor = url.searchParams.get('cursor');
  if (query.length > 200 || (cursor?.length ?? 0) > 200) return privateJson({ error: 'Search is too long.' }, 400);
  try {
    const data = await notionRequest(token, 'search', {
      method: 'POST',
      body: JSON.stringify({ query, page_size: 50, filter: { property: 'object', value: 'page' }, ...(cursor ? { start_cursor: cursor } : {}) }),
    });
    const pages = z.object({ results: z.array(z.unknown()), has_more: z.boolean(), next_cursor: z.string().nullable() }).parse(data);
    const destinations = pages.results.flatMap((page) => {
      try { return [notionDestination(page)]; } catch { return []; }
    });
    return privateJson({ destinations, nextCursor: pages.has_more ? pages.next_cursor : null });
  } catch {
    return privateJson({ error: 'Could not load your Notion pages. Reconnect or check the pages shared with PotionDex.' }, 502);
  }
};

export const POST: APIRoute = async ({ request }) => {
  if (!isPrivateMutation(request)) return privateJson({ error: 'Untrusted request origin.' }, 403);
  const session = getPrivateSession(request);
  const token = session?.providers.notion;
  if (!session || !token) return privateJson({ error: 'Connect your Notion account first.' }, 401);
  if (session.running) return privateJson({ error: 'A sync is already running.' }, 409);
  let pageId: string;
  try { pageId = z.object({ pageId: pageIdSchema }).parse(await request.json()).pageId; }
  catch { return privateJson({ error: 'Select a valid Notion page.' }, 400); }
  try {
    const destination = await verifyNotionDestination(token, pageId);
    // OAuth reconnection, expiry, disconnect or a sync may have happened while awaiting Notion.
    if (getPrivateSession(request) !== session || session.providers.notion !== token || session.running) {
      return privateJson({ error: 'Session changed. Refresh and select your destination again.' }, 409);
    }
    session.notionDestination = destination;
    delete session.brewPlan;
    delete session.automationPlan;
    return privateJson({ destination });
  } catch {
    return privateJson({ error: 'That page is not available to your connected Notion account.' }, 403);
  }
};