import { z } from 'zod';
import type { NotionPageReference } from './private-plan';

export const pageIdSchema = z.string().regex(/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i);

const richText = z.array(z.object({ plain_text: z.string() }));
const pageSchema = z.object({
  object: z.literal('page'), id: pageIdSchema,
  archived: z.boolean().optional(), in_trash: z.boolean().optional(),
  properties: z.record(z.string(), z.object({ type: z.string(), title: richText.optional() }).passthrough()),
});

export class NotionRequestError extends Error {
  constructor(public readonly status: number) {
    super('Notion could not complete this request. Check page access and integration permissions, then try again.');
  }
}

export async function notionRequest(token: string, path: string, init: RequestInit = {}) {
  const response = await fetch(`https://api.notion.com/v1/${path}`, {
    ...init,
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Notion-Version': '2022-06-28' },
  });
  if (!response.ok) throw new NotionRequestError(response.status);
  return response.json();
}

export function notionChildPage(value: unknown, parentId: string): NotionPageReference | undefined {
  const page = pageSchema.extend({ parent: z.object({ type: z.string(), page_id: pageIdSchema.optional() }).passthrough() }).parse(value);
  const normalize = (id: string) => id.replaceAll('-', '').toLowerCase();
  if (page.archived || page.in_trash || page.parent.type !== 'page_id' || !page.parent.page_id || normalize(page.parent.page_id) !== normalize(parentId)) return undefined;
  const destination = notionDestination(page);
  return { ...destination, url: `https://www.notion.so/${normalize(page.id)}` };
}

export function notionDestination(value: unknown) {
  const page = pageSchema.parse(value);
  if (page.archived || page.in_trash) throw new Error('Choose a page that is not archived or in the trash.');
  const title = Object.values(page.properties).find((property) => property.type === 'title')?.title;
  return { id: page.id, title: title?.map((part) => part.plain_text).join('').slice(0, 500) || 'Untitled page' };
}

export async function verifyNotionDestination(token: string, pageId: string) {
  return notionDestination(await notionRequest(token, `pages/${pageIdSchema.parse(pageId)}`));
}