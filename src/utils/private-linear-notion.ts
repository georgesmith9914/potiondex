import { z } from 'zod';
import type { BrewIssue } from './private-plan';
import type { PrivateSession } from './private-session';
import { getPrivateSession } from './private-session';
import { notionChildPage, notionRequest, pageIdSchema } from './private-notion';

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

export class BrewReviewChangedError extends Error {
  constructor() { super('A previously matched Notion page is no longer an active import in this destination. Take a fresh preview and approve the changed list before any replacement pages are created.'); }
}

export async function alreadyImported(token: string, parentId: string, issue: Pick<BrewIssue, 'id' | 'identifier'>, assertActive: () => void) {
  const normalize = (id: string) => id.replaceAll('-', '').toLowerCase();
  const searchSchema = z.object({
    results: z.array(z.object({ object: z.literal('page'), id: pageIdSchema, archived: z.boolean().optional(), in_trash: z.boolean().optional(), parent: z.object({ type: z.string(), page_id: pageIdSchema.optional() }).passthrough().superRefine((parent, context) => {
      if (parent.type === 'page_id' && !parent.page_id) context.addIssue({ code: z.ZodIssueCode.custom, message: 'Missing page parent ID' });
    }) })),
    has_more: z.boolean(), next_cursor: z.string().min(1).nullish(),
  });
  const blocksSchema = z.object({ results: z.array(z.object({ type: z.string(), archived: z.boolean().optional(), in_trash: z.boolean().optional(), paragraph: z.object({ rich_text: z.array(z.object({ plain_text: z.string() })) }).optional() }).superRefine((block, context) => {
    if (block.type === 'paragraph' && !block.paragraph) context.addIssue({ code: z.ZodIssueCode.custom, message: 'Missing paragraph data' });
  })) });
  let cursor: string | null = null;
  let searches = 0;
  do {
    assertActive();
    if (++searches > 10) throw new Error('There are too many matching pages to check safely. Choose a smaller Notion destination and peek again.');
    const data = searchSchema.parse(await notionRequest(token, 'search', {
      method: 'POST',
      body: JSON.stringify({ query: issue.identifier, page_size: 100, filter: { property: 'object', value: 'page' }, ...(cursor ? { start_cursor: cursor } : {}) }),
    }));
    for (const page of data.results) {
      if (page.archived || page.in_trash || !page.parent?.page_id || normalize(page.parent.page_id) !== normalize(parentId)) continue;
      assertActive();
      const current = notionChildPage(await notionRequest(token, `pages/${page.id}`), parentId);
      if (!current) continue;
      assertActive();
      const blocks = blocksSchema.parse(await notionRequest(token, `blocks/${page.id}/children?page_size=100`));
      if (blocks.results.some((block) => block.type === 'paragraph' && !block.archived && !block.in_trash && block.paragraph?.rich_text.map((part) => part.plain_text).join('') === `PotionDex Linear ID: ${issue.id}`)) return current;
    }
    if (data.has_more && !data.next_cursor) throw new Error('Notion returned incomplete pagination. A fresh preview is needed.');
    cursor = data.has_more ? data.next_cursor! : null;
  } while (cursor);
  return undefined;
}

export async function createIssuePage(token: string, parentId: string, issue: BrewIssue) {
  const paragraph = (content: string) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content } }] } });
  const response = await notionRequest(token, 'pages', {
    method: 'POST',
    body: JSON.stringify({
      parent: { page_id: parentId },
      properties: { title: { title: [{ text: { content: `[${issue.identifier}] ${issue.title}` } }] } },
      children: [paragraph(`PotionDex Linear ID: ${issue.id}`), paragraph(`Linear issue: ${issue.identifier}`), paragraph(`Status: ${issue.status}`), paragraph(`Link: ${issue.url}`)],
    }),
  });
  const page = notionChildPage(response, parentId);
  if (!page) throw new Error('Notion did not confirm an active child page in the approved destination. Check Notion before retrying.');
  return page;
}