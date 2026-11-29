import type { APIRoute } from 'astro';

function getCookie(request: Request, name: string) {
  const cookie = request.headers.get('cookie') ?? '';
  const match = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  if (!match) return undefined;
  try { return decodeURIComponent(match.slice(name.length + 1)); } catch { return undefined; }
}

export const POST: APIRoute = async ({ request }) => {
  const linearToken = getCookie(request, 'pd_linear_token');
  const notionToken = getCookie(request, 'pd_notion_token');
  if (!linearToken || !notionToken) {
    return new Response(JSON.stringify({
      error: 'Both services must be connected first',
      missing: [!linearToken ? 'linear' : null, !notionToken ? 'notion' : null].filter(Boolean),
    }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  }

  const parentPageId = import.meta.env.NOTION_PARENT_PAGE_ID;
  if (!parentPageId) {
    return new Response(JSON.stringify({ error: 'Notion destination page is not configured' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  }

  let issueCount = 0;
  let createdCount = 0;
  let skippedCount = 0;
  const created: Array<{ id: string; title: string; url: string }> = [];

  try {
    const linearResponse = await fetch('https://api.linear.app/graphql', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${linearToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: `query SyncIssues { issues(first: 10, orderBy: createdAt) { nodes { id identifier title url updatedAt state { name } } } }`,
      }),
    });
    if (!linearResponse.ok) throw new Error(`Linear request failed: ${linearResponse.status}`);
    const linearData = await linearResponse.json() as {
      data?: { issues?: { nodes?: Array<{ id: string; identifier: string; title: string; url: string; updatedAt: string; state?: { name: string } }> } };
      errors?: Array<{ message: string }>;
    };
    if (linearData.errors?.length) throw new Error(linearData.errors[0].message);

    const issues = linearData.data?.issues?.nodes ?? [];
    issueCount = issues.length;

    for (const issue of issues) {
      const title = `[${issue.identifier}] ${issue.title}`;
      const searchResponse = await fetch('https://api.notion.com/v1/search', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${notionToken}`,
          'Content-Type': 'application/json',
          'Notion-Version': '2022-06-28',
        },
        body: JSON.stringify({ query: title, page_size: 10, filter: { property: 'object', value: 'page' } }),
      });
      if (!searchResponse.ok) throw new Error(`Notion search failed: ${searchResponse.status}`);
      const searchData = await searchResponse.json() as { results?: Array<{ id: string; properties?: unknown }> };
      const duplicate = (searchData.results ?? []).some((page) => JSON.stringify(page.properties ?? {}).includes(title));
      if (duplicate) {
        skippedCount += 1;
        continue;
      }

      const pageResponse = await fetch('https://api.notion.com/v1/pages', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${notionToken}`,
          'Content-Type': 'application/json',
          'Notion-Version': '2022-06-28',
        },
        body: JSON.stringify({
          parent: { page_id: parentPageId },
          properties: {
            title: { title: [{ text: { content: title } }] },
          },
          children: [
            { object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content: `Linear issue: ${issue.identifier}` } }] } },
            { object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content: `Status: ${issue.state?.name ?? 'Unknown'}` } }] } },
            { object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content: `Link: ${issue.url}` } }] } },
          ],
        }),
      });
      if (!pageResponse.ok) {
        const detail = await pageResponse.text();
        throw new Error(`Notion create failed: ${pageResponse.status} ${detail.slice(0, 300)}`);
      }
      const page = await pageResponse.json() as { id: string; url?: string };
      created.push({ id: issue.id, title, url: page.url ?? '' });
      createdCount += 1;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Private sync failed';
    return new Response(JSON.stringify({ error: message }), { status: 502, headers: { 'Content-Type': 'application/json' } });
  }

  const response = new Response(JSON.stringify({ issueCount, createdCount, skippedCount, created }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  response.headers.append('Set-Cookie', 'pd_linear_token=; Path=/api/private; HttpOnly; SameSite=Lax; Max-Age=0');
  response.headers.append('Set-Cookie', 'pd_notion_token=; Path=/api/private; HttpOnly; SameSite=Lax; Max-Age=0');
  return response;
};
