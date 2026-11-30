import { z } from 'zod';
import type { BrewIssue } from './private-plan';
import type { PrivateSession } from './private-session';
import { getPrivateSession } from './private-session';
import { notionRequest } from './private-notion';

let activeOperations = 0;
const MAX_ACTIVE_OPERATIONS = 20;

export function claimBrew(session: PrivateSession) {
  if (session.running || activeOperations >= MAX_ACTIVE_OPERATIONS) return undefined;
  session.running = true;
  activeOperations++;
  return () => { session.running = false; activeOperations--; };
}

export function assertBrewSession(request: Request, session: PrivateSession) {
  if (getPrivateSession(request) !== session) throw new Error('Your ingredients have timed out or were cleared. Reconnect both services to brew again.');
}

export async function recentLinearIssues(token: string): Promise<Omit<BrewIssue, 'action'>[]> {
  const response = await fetch('https://api.linear.app/graphql', {
    method: 'POST', signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'query PotionIssues { issues(first: 10, orderBy: createdAt) { nodes { id identifier title url state { name } } } }' }),
  });
  if (!response.ok) throw new Error('Linear is out of reach. Reconnect Linear and try another peek.');
  const issue = z.object({ id: z.string().min(1), identifier: z.string().min(1).max(100), title: z.string().max(1800), url: z.string().url(), state: z.object({ name: z.string() }).nullish() });
  const parsed = z.object({ data: z.object({ issues: z.object({ nodes: z.array(issue).max(10) }) }).nullish(), errors: z.array(z.unknown()).optional() }).safeParse(await response.json());
  if (!parsed.success || parsed.data.errors?.length || !parsed.data.data) throw new Error('Linear could not read your issues. Check the connection permissions and try again.');
  return parsed.data.data.issues.nodes.map(({ state, ...item }) => ({ ...item, status: state?.name ?? 'Unknown' }));
}

export async function alreadyImported(token: string, parentId: string, issue: Pick<BrewIssue, 'id' | 'identifier'>, assertActive: () => void) {
  let cursor: string | null = null;
  let searches = 0;
  do {
    assertActive();
    if (++searches > 10) throw new Error('There are too many matching pages to check safely. Choose a smaller Notion destination and peek again.');
    const data = await notionRequest(token, 'search', {
      method: 'POST',
      body: JSON.stringify({ query: issue.identifier, page_size: 100, filter: { property: 'object', value: 'page' }, ...(cursor ? { start_cursor: cursor } : {}) }),
    }) as { results: Array<{ id: string; parent?: { page_id?: string } }>; has_more: boolean; next_cursor: string | null };
    for (const page of data.results) {
      if (page.parent?.page_id?.replaceAll('-', '') !== parentId.replaceAll('-', '')) continue;
      assertActive();
      const blocks = await notionRequest(token, `blocks/${page.id}/children?page_size=100`) as { results: Array<{ paragraph?: { rich_text?: Array<{ plain_text: string }> } }> };
      if (blocks.results.some((block) => block.paragraph?.rich_text?.map((part) => part.plain_text).join('') === `PotionDex Linear ID: ${issue.id}`)) return true;
    }
    cursor = data.has_more ? data.next_cursor : null;
  } while (cursor);
  return false;
}

export async function createIssuePage(token: string, parentId: string, issue: BrewIssue) {
  const paragraph = (content: string) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content } }] } });
  return notionRequest(token, 'pages', {
    method: 'POST',
    body: JSON.stringify({
      parent: { page_id: parentId },
      properties: { title: { title: [{ text: { content: `[${issue.identifier}] ${issue.title}` } }] } },
      children: [paragraph(`PotionDex Linear ID: ${issue.id}`), paragraph(`Linear issue: ${issue.identifier}`), paragraph(`Status: ${issue.status}`), paragraph(`Link: ${issue.url}`)],
    }),
  }) as Promise<{ id: string; url?: string }>;
}