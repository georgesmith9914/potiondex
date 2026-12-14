import { Buffer } from 'node:buffer';
import { z } from 'zod';
import { notionRequest, notionChildPage, notionDestination, pageIdSchema, NotionRequestError } from './private-notion';
import { automationLink } from './automation-links';
import { taskResources, verifyTaskDestination, matchTask, createTask } from './automation-task-adapters';

export type AutomationProvider = 'slack' | 'github' | 'calendar' | 'gmail' | 'hubspot' | 'linear' | 'notion' | 'asana' | 'monday';
export type Resource = { id: string; title: string; url?: string };
export type AutomationItem = { id: string; title: string; body: string; sourceUrl: string; marker: string; action: 'create' | 'skip'; existing?: Resource; recipient?: string };
export type AutomationSelection = { sourceId: string; destinationId: string; date: string };
export type AutomationId = 'slack-linear-intake' | 'github-slack-digest' | 'calendar-notion-prep' | 'gmail-notion-inbox' | 'hubspot-gmail-followup' | 'gmail-linear-tasks' | 'gmail-asana-tasks' | 'gmail-monday-items' | 'slack-asana-intake' | 'slack-monday-intake';
export type Tokens = Partial<Record<AutomationProvider, string>>;

// No token/content cache, retries, logging, persistence, or model calls. The caller owns
// approval and session lifetime. createAutomationItem accepts a SERVER-OWNED reviewed
// item, never client-submitted content. Rechecks are not an atomic exactly-once lock.
const adapters = {
  'slack-linear-intake': ['slack', 'linear'],
  'github-slack-digest': ['github', 'slack'],
  'calendar-notion-prep': ['calendar', 'notion'],
  'gmail-notion-inbox': ['gmail', 'notion'],
  'hubspot-gmail-followup': ['hubspot', 'gmail'],
  'gmail-linear-tasks': ['gmail', 'linear'],
  'gmail-asana-tasks': ['gmail', 'asana'],
  'gmail-monday-items': ['gmail', 'monday'],
  'slack-asana-intake': ['slack', 'asana'],
  'slack-monday-intake': ['slack', 'monday'],
} as const;
const automationId = z.enum(['slack-linear-intake', 'github-slack-digest', 'calendar-notion-prep', 'gmail-notion-inbox', 'hubspot-gmail-followup', 'gmail-linear-tasks', 'gmail-asana-tasks', 'gmail-monday-items', 'slack-asana-intake', 'slack-monday-intake']);
const slackImport = (id: AutomationId) => ['slack-linear-intake', 'slack-asana-intake', 'slack-monday-intake'].includes(id);
const starredImport = (id?: AutomationId) => !!id && ['gmail-linear-tasks', 'gmail-asana-tasks', 'gmail-monday-items'].includes(id);
const opaqueId = z.string().min(1).max(500).regex(/^[^\s\x00-\x1f\x7f]+$/);
const numericId = z.string().regex(/^[1-9]\d{0,29}$/);
const gmailId = z.string().regex(/^[a-f0-9]{1,64}$/i);
const draftId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const channelId = z.string().regex(/^[CG][A-Z0-9]{2,30}$/);
const userId = z.string().regex(/^[UW][A-Z0-9]{2,30}$/);
const slackTs = z.string().regex(/^\d{10}\.\d{6}$/);
const text = z.string().max(100_000);
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((date) => {
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
});
const selectionSchema = z.object({ sourceId: opaqueId, destinationId: opaqueId, date: dateSchema }).strict();
const linkSchema = z.string().max(2000).url().refine(automationLink);
const resourceSchema = z.object({ id: opaqueId, title: z.string().min(1).max(500), url: linkSchema.optional() });
const emailSchema = z.string().max(254).email().regex(/^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Za-z0-9.-]+$/);
const itemSchema = z.object({
  id: opaqueId, title: z.string().min(1).max(500), body: z.string().min(1).max(100_000),
  sourceUrl: linkSchema, marker: z.string().min(1).max(1500).regex(/^[^\r\n]+$/),
  action: z.enum(['create', 'skip']), existing: resourceSchema.optional(), recipient: emailSchema.optional(),
}).strict();
const googlePaging = { nextPageToken: z.string().min(1).optional() };
const slackPaging = { has_more: z.boolean().optional(), response_metadata: z.object({ next_cursor: z.string().optional() }).optional() };
const pageInfo = z.object({ hasNextPage: z.boolean() });
const activeFlags = { archived: z.boolean().optional(), in_trash: z.boolean().optional() };
const normalizePage = (id: string) => pageIdSchema.parse(id).replaceAll('-', '').toLowerCase();
const sameId = (provider: AutomationProvider, a: string, b: string) => provider === 'notion' ? normalizePage(a) === normalizePage(b) : a === b;
const plain = (value: string) => value.replace(/<[^>]*>/g, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
const line = (value: string, max = 300) => plain(value).replace(/\s+/g, ' ').trim().slice(0, max);
const exactLine = (body: string, marker: string) => body.replaceAll('\r\n', '\n').split('\n').includes(marker);
const encode = encodeURIComponent;
const jsonPost = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });
const noop = () => {};

// The task adapter's reverse value import is read only inside fail(), after
// module initialization. Keep it out of top-level schemas/defaults (ESM TDZ).
export class AutomationAdapterError extends Error {}
const AdapterError = AutomationAdapterError;
function fail(message: string): never { throw new AdapterError(message); }
function permissions(provider: AutomationProvider): never {
  const guidance: Record<AutomationProvider, string> = {
    slack: 'Reconnect your Slack user account with this Potion’s required channel/history and member-read or posting permissions; choose an accessible channel. Intake does not request chat write.',
    github: 'Reconnect GitHub with access to your repositories, pull requests, and releases.',
    calendar: 'Reconnect Google Calendar with calendar-list and event read permissions.',
    gmail: 'Reconnect Gmail with this Potion’s required permissions: read-only for mail imports, read and compose only for the draft garden. Mail is never sent.',
    hubspot: 'Reconnect HubSpot with deal, pipeline, account, and associated-contact read permissions.',
    linear: 'Reconnect Linear with team/issue read and issue create permissions.',
    notion: 'Share an active destination page with the Notion connection and allow reading and inserting content.',
    asana: 'Reconnect Asana with workspace/project/task read and task write permissions; choose an active project.',
    monday: 'Reconnect monday with account/board read and board write permissions; choose an active board, group and long-text column.',
  };
  fail(`${provider === 'github' ? 'GitHub' : provider === 'gmail' ? 'Gmail' : provider[0].toUpperCase() + provider.slice(1)} access was not confirmed. ${guidance[provider]}`);
}
async function safe<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); }
  catch (error) {
    if (error instanceof AdapterError) throw error;
    if (error instanceof NotionRequestError) {
      if ([401, 403, 404].includes(error.status)) permissions('notion');
      fail('Notion could not complete the request. Check the destination before retrying a write; no automatic retry was made.');
    }
    // Never expose Zod input, fetch exceptions, GraphQL errors, or provider payloads.
    fail('Automation could not be verified safely. Check connections and permissions, then take a fresh preview. A failed write may have completed; check the destination before retrying.');
  }
}
function tokenFor(tokens: Tokens, provider: AutomationProvider) {
  const token = z.string().min(1).max(16_000).regex(/^[^\s\x00-\x1f\x7f]+$/).safeParse(tokens[provider]);
  if (!token.success) permissions(provider);
  return token.data;
}
const origins = {
  slack: 'https://slack.com/api/', github: 'https://api.github.com/',
  calendar: 'https://www.googleapis.com/calendar/v3/', gmail: 'https://gmail.googleapis.com/gmail/v1/users/me/',
  hubspot: 'https://api.hubapi.com/', linear: 'https://api.linear.app/',
} as const;
async function request(provider: keyof typeof origins, tokens: Tokens, path: string, assertActive: () => void, init: RequestInit = {}) {
  assertActive();
  const token = tokenFor(tokens, provider);
  const response = await fetch(origins[provider] + path, {
    ...init, redirect: 'error', signal: AbortSignal.timeout(15_000), cache: 'no-store',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
      ...(provider === 'github' ? { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } : {}) },
  });
  assertActive();
  if (!response.ok) {
    if ([401, 403, 404].includes(response.status)) permissions(provider);
    if (response.status === 429) fail(`${provider} is rate limited. Wait before taking a fresh preview; no automatic retry was made.`);
    fail(`${provider} could not complete the request. Check the destination before retrying a write.`);
  }
  const value: unknown = await response.json();
  assertActive();
  if (provider === 'slack') {
    const envelope = z.object({ ok: z.boolean(), error: z.string().optional() }).parse(value);
    if (!envelope.ok) permissions('slack');
  }
  if (provider === 'linear') {
    const envelope = z.object({ data: z.unknown().optional(), errors: z.array(z.unknown()).optional() }).parse(value);
    if (envelope.errors?.length || !envelope.data) permissions('linear');
  }
  return { value, headers: response.headers };
}
async function notion(tokens: Tokens, path: string, assertActive: () => void, init: RequestInit = {}): Promise<unknown> {
  assertActive();
  const result: unknown = await notionRequest(tokenFor(tokens, 'notion'), path, { ...init, redirect: 'error', cache: 'no-store' });
  assertActive();
  return result;
}
function complete(more: unknown) { if (more) fail('The 100-record safety bound or incomplete pagination prevents a reliable check. Narrow the selection or destination before brewing.'); }
function completeSlack(data: z.infer<z.ZodObject<typeof slackPaging>>) { complete(data.has_more || data.response_metadata?.next_cursor?.trim()); }
function completeGithub(headers: Headers) { complete(/rel="next"/.test(headers.get('link') ?? '')); }
function day(date: string) {
  const start = Date.parse(`${dateSchema.parse(date)}T00:00:00Z`);
  return { start, end: start + 86_400_000, min: new Date(start).toISOString(), max: new Date(start + 86_400_000).toISOString() };
}
function inDay(value: string, date: string) { const { start, end } = day(date); const time = Date.parse(value); return time >= start && time < end; }
function marker(id: AutomationId, selection: AutomationSelection, sourceItemId: string) {
  return `PotionDex ${id}: ${sourceItemId}${['github-slack-digest', 'calendar-notion-prep', 'hubspot-gmail-followup'].includes(id) ? `:${selection.date}` : ''}`;
}
function searchKey(id: AutomationId, selection: AutomationSelection, item: Pick<AutomationItem, 'id'>) {
  // Every generated Notion title includes this exact key, even after truncation.
  return id === 'gmail-notion-inbox' ? `Gmail ${gmailId.parse(item.id)}` : selection.date;
}
function proposed(id: AutomationId, selection: AutomationSelection, sourceItemId: string, title: string, body: string, sourceUrl: string, recipient?: string): AutomationItem {
  const mark = marker(id, selection, sourceItemId);
  return itemSchema.parse({ id: sourceItemId, title, body: `${mark}\n\n${body}`, sourceUrl, marker: mark, action: 'create', ...(recipient ? { recipient } : {}) });
}

const slackChannel = z.object({
  id: channelId, name: z.string().min(1).max(500), is_member: z.boolean(), is_archived: z.boolean(),
  is_channel: z.boolean().optional(), is_group: z.boolean().optional(), is_im: z.boolean().optional(), is_mpim: z.boolean().optional(),
  is_read_only: z.boolean().optional(), is_frozen: z.boolean().optional(), is_thread_only: z.boolean().optional(),
  properties: z.object({ posting_restricted_to: z.object({ type: z.array(z.string()).optional(), user: z.array(userId).optional(), subteam: z.array(z.string()).optional() }).optional() }).optional(),
});
function joined(channel: z.infer<typeof slackChannel>) { return channel.is_member && !channel.is_archived && !channel.is_im && !channel.is_mpim && (channel.is_channel || channel.is_group); }
function writable(channel: z.infer<typeof slackChannel>, user: string) {
  if (!joined(channel) || channel.is_read_only || channel.is_frozen || channel.is_thread_only) return false;
  const restriction = channel.properties?.posting_restricted_to;
  // Unknown role/subteam restrictions are conservatively excluded; no write probe.
  return !restriction || !(restriction.type?.length || restriction.user?.length || restriction.subteam?.length) || !!restriction.user?.includes(user);
}
async function slackIdentity(tokens: Tokens, assertActive: () => void) {
  if (!tokenFor(tokens, 'slack').startsWith('xoxp-')) permissions('slack');
  const { value } = await request('slack', tokens, 'auth.test', assertActive);
  const auth = z.object({ user_id: userId, team_id: z.string().regex(/^T[A-Z0-9]{2,30}$/), bot_id: z.string().optional() }).parse(value);
  if (auth.bot_id) permissions('slack');
  return auth;
}
const slackUrl = (team: string, channel: string, ts?: string) => `https://app.slack.com/client/${team}/${channel}${ts ? `/thread/${channel}-${slackTs.parse(ts)}` : ''}`;
const notionPage = z.object({ object: z.literal('page'), id: pageIdSchema, ...activeFlags,
  parent: z.object({ type: z.string(), page_id: pageIdSchema.optional() }).passthrough().superRefine((parent, ctx) => {
    if (parent.type === 'page_id' && !parent.page_id) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Missing parent' });
  }), properties: z.record(z.string(), z.object({ type: z.string(), title: z.array(z.object({ plain_text: z.string() })).optional() }).passthrough()),
});
const notionResults = z.object({ results: z.array(notionPage).max(100), has_more: z.boolean(), next_cursor: z.string().nullish() });
const repoSchema = z.object({ id: z.number().int().positive().safe(), full_name: z.string().regex(/^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/).refine((name) => !['.', '..'].includes(name.split('/')[1])), permissions: z.object({ pull: z.boolean() }), disabled: z.boolean().optional() });

async function resources(provider: AutomationProvider, kind: 'source' | 'destination', tokens: Tokens, assertActive: () => void, id?: AutomationId): Promise<Resource[]> {
  if (provider === 'asana' || provider === 'monday') return taskResources(provider, tokens, assertActive);
  if (provider === 'slack') {
    const auth = await slackIdentity(tokens, assertActive);
    const { value } = await request('slack', tokens, 'conversations.list?types=public_channel,private_channel&exclude_archived=true&limit=100', assertActive);
    const data = z.object({ channels: z.array(slackChannel).max(100), ...slackPaging }).parse(value);
    completeSlack(data);
    const result: Resource[] = [];
    for (const candidate of data.channels.filter(joined)) {
      if (kind === 'destination') {
        const { value } = await request('slack', tokens, `conversations.info?channel=${channelId.parse(candidate.id)}`, assertActive);
        const current = z.object({ channel: slackChannel }).parse(value).channel;
        if (current.id !== candidate.id || !writable(current, auth.user_id)) continue;
      }
      result.push({ id: candidate.id, title: `#${line(candidate.name, 490)}`, url: slackUrl(auth.team_id, candidate.id) });
    }
    return result;
  }
  if (provider === 'github') {
    const { value, headers } = await request('github', tokens, 'user/repos?per_page=100&sort=full_name&affiliation=owner,collaborator,organization_member', assertActive);
    const repos = z.array(repoSchema).max(100).parse(value); completeGithub(headers);
    return repos.filter((repo) => repo.permissions.pull && !repo.disabled).map((repo) => ({ id: String(repo.id), title: repo.full_name, url: `https://github.com/${repo.full_name}` }));
  }
  if (provider === 'linear') {
    const { value } = await request('linear', tokens, 'graphql', assertActive, jsonPost({ query: 'query AutomationTeams { teams(first: 100) { nodes { id name } pageInfo { hasNextPage } } }' }));
    const data = z.object({ data: z.object({ teams: z.object({ nodes: z.array(z.object({ id: z.string().uuid(), name: z.string().min(1).max(500) })).max(100), pageInfo }) }) }).parse(value).data.teams;
    complete(data.pageInfo.hasNextPage); return data.nodes.map(({ id, name }) => ({ id, title: line(name, 500) || 'Untitled team' }));
  }
  if (provider === 'notion') {
    const data = notionResults.parse(await notion(tokens, 'search', assertActive, jsonPost({ page_size: 100, filter: { property: 'object', value: 'page' } })));
    complete(data.has_more);
    return data.results.filter((page) => !page.archived && !page.in_trash).map((page) => ({ ...notionDestination(page), url: `https://www.notion.so/${normalizePage(page.id)}` }));
  }
  if (provider === 'calendar') {
    const { value } = await request('calendar', tokens, 'users/me/calendarList?maxResults=100', assertActive);
    const data = z.object({ items: z.array(z.object({ id: opaqueId, summary: z.string().min(1).max(500), accessRole: z.enum(['none', 'freeBusyReader', 'reader', 'writer', 'writerWithoutPrivateAccess', 'owner']), deleted: z.boolean().optional() })).max(100), ...googlePaging }).parse(value);
    complete(data.nextPageToken);
    return data.items.filter((calendar) => !calendar.deleted && !['none', 'freeBusyReader'].includes(calendar.accessRole)).map((calendar) => ({ id: calendar.id, title: line(calendar.summary, 500) || 'Untitled calendar', url: `https://calendar.google.com/calendar/u/0/r?cid=${encode(calendar.id)}` }));
  }
  if (provider === 'gmail') {
    const { value } = await request('gmail', tokens, 'profile', assertActive);
    z.object({ emailAddress: emailSchema }).parse(value);
    if (kind === 'destination') return [{ id: 'drafts', title: 'Gmail drafts — never sent' }];
    const response = await request('gmail', tokens, 'labels', assertActive);
    const data = z.object({ labels: z.array(z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/), name: z.string().min(1).max(500), type: z.enum(['system', 'user']) })).max(100) }).parse(response.value);
    return data.labels.filter((label) => !starredImport(id) || (label.id === 'STARRED' && label.type === 'system') || label.type === 'user')
      .map((label) => ({ id: label.id, title: line(label.name, 500) || 'Untitled label' }));
  }
  const { value } = await request('hubspot', tokens, 'crm/v3/pipelines/deals', assertActive);
  return z.object({ results: z.array(z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/), label: z.string().min(1).max(500), archived: z.boolean().optional() })).max(100) }).parse(value).results
    .filter((pipeline) => !pipeline.archived).map((pipeline) => ({ id: pipeline.id, title: line(pipeline.label, 500) || 'Untitled pipeline' }));
}

export async function listAutomationResources(id: AutomationId, kind: 'source' | 'destination', tokens: Tokens, assertActive: () => void = noop): Promise<Resource[]> {
  return safe(async () => {
    const provider = adapters[automationId.parse(id)][z.enum(['source', 'destination']).parse(kind) === 'source' ? 0 : 1];
    assertActive();
    const result = z.array(resourceSchema).max(100).parse(await resources(provider, kind, tokens, assertActive, id));
    assertActive();
    return result;
  });
}
async function verify(id: AutomationId, selection: AutomationSelection, tokens: Tokens, assertActive: () => void) {
  automationId.parse(id); selectionSchema.parse(selection); assertActive();
  const [sourceProvider, destinationProvider] = adapters[id];
  const source = (await resources(sourceProvider, 'source', tokens, assertActive, id)).find((resource) => sameId(sourceProvider, resource.id, selection.sourceId));
  if (!source) permissions(sourceProvider);
  const destination = (await resources(destinationProvider, 'destination', tokens, assertActive)).find((resource) => sameId(destinationProvider, resource.id, selection.destinationId));
  if (!destination) permissions(destinationProvider);
  if (destinationProvider === 'asana' || destinationProvider === 'monday') await verifyTaskDestination(destinationProvider, selection.destinationId, tokens, assertActive);
  if (destinationProvider === 'notion') {
    const current = notionDestination(await notion(tokens, `pages/${pageIdSchema.parse(destination.id)}`, assertActive));
    if (!sameId('notion', current.id, destination.id)) permissions('notion');
  }
  assertActive(); return { source, destination };
}
export async function verifyAutomationResources(id: AutomationId, selection: AutomationSelection, tokens: Tokens, assertActive: () => void): Promise<void> {
  return safe(async () => { await verify(id, selection, tokens, assertActive); });
}

const slackMessage = z.object({ type: z.literal('message'), ts: slackTs, text, user: userId.optional(), bot_id: z.string().optional(), app_id: z.string().optional(), subtype: z.string().optional() });
const slackHistory = z.object({ messages: z.array(slackMessage).max(100), has_more: z.boolean(), response_metadata: z.object({ next_cursor: z.string().optional() }).optional() });
const dealProperties = z.object({ dealname: z.string().min(1).max(1000), pipeline: z.string().min(1), dealstage: z.string().min(1), hs_next_activity_date: z.string().min(1), amount: z.string().nullish() });
const dealSchema = z.object({ id: numericId, archived: z.boolean().optional(), properties: dealProperties });
function due(deal: z.infer<typeof dealSchema>, selection: AutomationSelection) {
  const value = deal.properties.hs_next_activity_date;
  const time = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
  if (!Number.isFinite(time)) fail('HubSpot returned an unreadable follow-up date. Review the deal before brewing.');
  return !deal.archived && deal.properties.pipeline === selection.sourceId && time < day(selection.date).end;
}
async function dealRecipient(dealId: string, tokens: Tokens, assertActive: () => void) {
  const { value } = await request('hubspot', tokens, `crm/v4/objects/deals/${numericId.parse(dealId)}/associations/contacts?limit=100`, assertActive);
  const data = z.object({ results: z.array(z.object({ toObjectId: z.number().int().positive().safe() })).max(100), paging: z.object({ next: z.unknown().optional() }).optional() }).parse(value);
  complete(data.paging?.next);
  const emails = new Set<string>();
  for (const association of data.results) {
    const response = await request('hubspot', tokens, `crm/v3/objects/contacts/${association.toObjectId}?properties=email`, assertActive);
    const contact = z.object({ id: numericId, archived: z.boolean().optional(), properties: z.object({ email: z.string().nullish() }) }).parse(response.value);
    if (contact.id !== String(association.toObjectId)) permissions('hubspot');
    const email = emailSchema.safeParse(contact.properties.email);
    if (!contact.archived && email.success) emails.add(email.data);
  }
  if (emails.size > 1) fail('This deal has multiple contact email addresses. Choose an unambiguous recipient in HubSpot before brewing.');
  return [...emails][0]; // Missing/unsafe email: no draft proposed, never invented.
}
async function hubspotPortal(tokens: Tokens, assertActive: () => void) {
  const { value } = await request('hubspot', tokens, 'account-info/v3/details', assertActive);
  return z.object({ portalId: z.number().int().positive().safe() }).parse(value).portalId;
}
const dealUrl = (portal: number, id: string) => `https://app.hubspot.com/contacts/${portal}/record/0-3/${numericId.parse(id)}`;

async function candidates(id: AutomationId, selection: AutomationSelection, source: Resource, tokens: Tokens, assertActive: () => void): Promise<AutomationItem[]> {
  if (slackImport(id)) {
    const auth = await slackIdentity(tokens, assertActive);
    const { start, end } = day(selection.date);
    const items: AutomationItem[] = [];
    const cursors = new Set<string>();
    let cursor = '';
    let scanned = 0;
    do {
      const { value } = await request('slack', tokens, `conversations.history?channel=${channelId.parse(source.id)}&limit=10&oldest=${start / 1000}&latest=${end / 1000}&inclusive=true${cursor ? `&cursor=${encode(cursor)}` : ''}`, assertActive);
      const data = slackHistory.parse(value);
      if (data.messages.length > 10) fail('Slack returned too many preview messages.');
      scanned += data.messages.length;
      if (scanned > 100) complete(true);
      // Fetch past bots/system messages to propose the latest ten HUMAN messages,
      // while retaining a strict 100-record ceiling on this source scan.
      for (const message of data.messages.filter((message) => message.user && !message.bot_id && !message.app_id && (!message.subtype || message.subtype === 'thread_broadcast') && Number(message.ts) >= start / 1000 && Number(message.ts) < end / 1000 && message.text.trim())) {
        const author = await request('slack', tokens, `users.info?user=${userId.parse(message.user)}`, assertActive);
        const user = z.object({ user: z.object({ id: userId, is_bot: z.boolean(), is_app_user: z.boolean().optional() }) }).parse(author.value).user;
        if (user.id !== message.user) permissions('slack');
        if (user.is_bot || user.is_app_user) continue;
        const url = slackUrl(auth.team_id, source.id, message.ts);
        // Preserve literal Slack markup in new task titles, rather than treating
        // mentions/angle-bracket text as HTML. Keep the existing Linear contract.
        const literal = message.text.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
        if (id !== 'slack-linear-intake' && !literal) fail('Slack returned a message without a readable literal title. Narrow the selection.');
        const title = id === 'slack-linear-intake' ? line(message.text, 180) || 'Slack intake' : `${literal.slice(0, 180)}${id === 'slack-monday-intake' ? ` [Slack ${source.id}:${message.ts}]` : ''}`;
        const kind = id === 'slack-asana-intake' ? 'task' : id === 'slack-monday-intake' ? 'item' : 'issue';
        const candidate = proposed(id, selection, `${source.id}:${message.ts}`, title, `Proposed ${kind} from ${source.title}\nSource: ${url}\n\nMessage (verbatim):\n${message.text}`, url);
        if (id === 'slack-monday-intake' && candidate.body.length > 2000) fail('This message exceeds monday’s 2,000-character long-text limit. Narrow the selection; no content was truncated or written.');
        items.push(candidate);
        if (items.length === 10) return items;
      }
      cursor = data.has_more ? data.response_metadata?.next_cursor?.trim() || '' : '';
      if (data.has_more && (!cursor || scanned >= 100 || cursors.has(cursor))) complete(true);
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return items;
  }
  if (id === 'github-slack-digest') {
    const repo = repoSchema.shape.full_name.parse(source.title);
    const query = encode(`repo:${repo} is:pr is:merged merged:${selection.date}`);
    const search = await request('github', tokens, `search/issues?q=${query}&per_page=100&sort=created&order=asc`, assertActive);
    const matches = z.object({ total_count: z.number().int().nonnegative(), incomplete_results: z.boolean(), items: z.array(z.object({ number: z.number().int().positive().safe() })).max(100) }).parse(search.value);
    completeGithub(search.headers); complete(matches.incomplete_results || matches.total_count > 100 || matches.total_count !== matches.items.length);
    const rows: string[] = [];
    for (const match of matches.items) {
      const { value } = await request('github', tokens, `repos/${repo}/pulls/${match.number}`, assertActive);
      const pull = z.object({ number: z.number().int().positive(), title: text, merged_at: z.string().datetime({ offset: true }).nullable(), base: z.object({ repo: z.object({ id: z.number().int().positive() }) }) }).parse(value);
      if (pull.number !== match.number || String(pull.base.repo.id) !== source.id) permissions('github');
      if (pull.merged_at && inDay(pull.merged_at, selection.date)) rows.push(`Merged PR #${pull.number}: ${line(pull.title, 160)}\nhttps://github.com/${repo}/pull/${pull.number}`);
    }
    const releases = await request('github', tokens, `repos/${repo}/releases?per_page=100`, assertActive);
    const releaseList = z.array(z.object({ id: z.number().int().positive().safe(), name: text.nullable(), tag_name: z.string().min(1).max(1000), published_at: z.string().datetime({ offset: true }).nullable(), draft: z.boolean() })).max(100).parse(releases.value);
    completeGithub(releases.headers);
    for (const release of releaseList) if (!release.draft && release.published_at && inDay(release.published_at, selection.date)) rows.push(`Release: ${line(release.name || release.tag_name, 160)}\nhttps://github.com/${repo}/releases/tag/${encode(release.tag_name)}`);
    complete(rows.length > 100);
    const body = `${repo} — ${selection.date} (UTC)\n\n${rows.length ? rows.join('\n\n') : 'No merged pull requests or published releases on this day.'}`;
    if (body.length > 30_000) fail('The daily digest is too large to post safely.');
    return [proposed(id, selection, source.id, `${repo} — ${selection.date}`, body, source.url!)];
  }
  if (id === 'calendar-notion-prep') {
    const { min, max } = day(selection.date);
    const params = new URLSearchParams({ timeMin: min, timeMax: max, timeZone: 'UTC', singleEvents: 'true', orderBy: 'startTime', maxResults: '100' });
    const { value } = await request('calendar', tokens, `calendars/${encode(source.id)}/events?${params}`, assertActive);
    const time = z.object({ dateTime: z.string().datetime({ offset: true }).optional(), date: dateSchema.optional() }).refine((value) => !!value.dateTime !== !!value.date);
    const data = z.object({ items: z.array(z.object({ id: opaqueId, status: z.enum(['confirmed', 'tentative', 'cancelled']), summary: text.optional(), description: text.optional(), location: text.optional(), start: time.optional(), end: time.optional() })).max(100), ...googlePaging }).parse(value);
    complete(data.nextPageToken);
    const agenda = data.items.filter((event) => event.status !== 'cancelled').map((event) => {
      if (!event.start || !event.end) fail('Calendar returned an incomplete event. Take a fresh preview.');
      return `${event.start.dateTime || event.start.date} → ${event.end.dateTime || event.end.date}: ${line(event.summary || 'Untitled event', 200)}\n${event.location ? `Location: ${line(event.location)}\n` : ''}${event.description ? `Provided agenda/description:\n${plain(event.description)}\n` : 'No agenda supplied.\n'}`;
    });
    return [proposed(id, selection, source.id, `Calendar prep ${selection.date} — ${line(source.title, 200)}`, `Calendar: ${source.title}\nDate: ${selection.date} (UTC)\n\n${agenda.join('\n') || 'No events on this day.'}\n\nBlank preparation questions — fill in yourself:\nWhat do I want to ask?\n\nWhat do I need to bring?\n\nNotes (not generated):\n`, source.url!)];
  }
  if (id === 'gmail-notion-inbox' || starredImport(id)) {
    const { value } = await request('gmail', tokens, `messages?labelIds=${encode(source.id)}&maxResults=10`, assertActive);
    const list = z.object({ messages: z.array(z.object({ id: gmailId })).max(10).optional(), resultSizeEstimate: z.number().int().nonnegative(), ...googlePaging }).parse(value);
    if (!list.messages && list.resultSizeEstimate !== 0) fail('Gmail returned an incomplete inbox listing.');
    const result: AutomationItem[] = [];
    for (const reference of list.messages ?? []) {
      const response = await request('gmail', tokens, `messages/${reference.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Date`, assertActive);
      const message = z.object({ id: gmailId, labelIds: z.array(z.string()).max(100), snippet: text, internalDate: z.string().regex(/^\d+$/), payload: z.object({ headers: z.array(z.object({ name: z.string(), value: text })).max(100) }) }).parse(response.value);
      if (message.id !== reference.id || !message.labelIds.includes(source.id)) permissions('gmail');
      // Headers are plain text, not HTML. Preserve real display-name/email pairs.
      const normalizedHeader = (name: string) => (message.payload.headers.find((header) => header.name.toLowerCase() === name)?.value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
      const header = (name: string) => normalizedHeader(name).slice(0, starredImport(id) ? 100_000 : 1000) || '(not supplied)';
      const url = `https://mail.google.com/mail/u/0/#all/${message.id}`;
      const subject = header('subject') || '(not supplied)';
      // Linear titles are literal header text, not an inferred task. Disclose the
      // bounded fallback in the reviewed body, including missing/blank subjects.
      const title = starredImport(id) ? `${subject.slice(0, 200)}${id === 'gmail-monday-items' ? ` [Gmail ${message.id}]` : ''}` : `Gmail ${message.id} — ${line(subject, 200)}`;
      const titleNote = starredImport(id) ? `${id === 'gmail-asana-tasks' ? 'Task title' : id === 'gmail-monday-items' ? 'Item name' : 'Issue title'}: ${!normalizedHeader('subject') ? 'Missing subject fallback: (not supplied)' : subject.length > 200 ? 'Subject truncated to 200 characters' : 'Subject header (whitespace normalized)'}${id === 'gmail-monday-items' ? '; Gmail ID appended for reference; duplicates require the exact body marker' : ''}\n` : '';
      const snippet = starredImport(id) ? message.snippet.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '') : plain(message.snippet);
      const candidate = proposed(id, selection, message.id, title, `${titleNote}Label: ${source.title}\nSubject: ${subject}\nFrom: ${header('from')}\nTo: ${header('to')}\nDate header: ${header('date')}\nReceived timestamp (milliseconds): ${message.internalDate}\nSource: ${url}\n\nProvided snippet (not an inferred task list):\n${snippet}`, url);
      if (id === 'gmail-monday-items' && candidate.body.length > 2000) fail('This message exceeds monday’s 2,000-character long-text limit. Narrow the selection; no content was truncated or written.');
      result.push(candidate);
    }
    return result;
  }
  const { value } = await request('hubspot', tokens, 'crm/v3/objects/deals/search', assertActive, jsonPost({
    filterGroups: [{ filters: [{ propertyName: 'pipeline', operator: 'EQ', value: source.id }, { propertyName: 'hs_next_activity_date', operator: 'HAS_PROPERTY' }, { propertyName: 'hs_next_activity_date', operator: 'LTE', value: String(day(selection.date).end - 1) }] }],
    properties: ['dealname', 'pipeline', 'dealstage', 'hs_next_activity_date', 'amount'], sorts: ['hs_next_activity_date'], limit: 10,
  }));
  const deals = z.object({ results: z.array(dealSchema).max(10), total: z.number().int().nonnegative() }).parse(value);
  const portal = await hubspotPortal(tokens, assertActive);
  const result: AutomationItem[] = [];
  for (const deal of deals.results) {
    if (!due(deal, selection)) continue;
    const recipient = await dealRecipient(deal.id, tokens, assertActive);
    if (!recipient) continue;
    const url = dealUrl(portal, deal.id);
    result.push(proposed(id, selection, deal.id, `Follow-up: ${line(deal.properties.dealname, 180)}`, `Hello,\n\nI am following up about ${line(deal.properties.dealname)}.\nCould you share an update?\n\nRecord details for review:\nDeal ID: ${deal.id}\nStage: ${line(deal.properties.dealstage)}\nNext activity date: ${deal.properties.hs_next_activity_date}\n${deal.properties.amount ? `Recorded amount: ${line(deal.properties.amount)}\n` : ''}Record: ${url}\n\nPlease review and edit this draft before sending it yourself.`, url, recipient));
  }
  return result;
}

function reviewed(id: AutomationId, selection: AutomationSelection, value: AutomationItem): AutomationItem {
  const item = itemSchema.parse(value);
  if (item.marker !== marker(id, selection, item.id) || !item.body.startsWith(`${item.marker}\n\n`)) fail('The reviewed source marker changed. Take a fresh preview.');
  if (slackImport(id)) {
    const [channel, ts, ...extra] = item.id.split(':');
    channelId.parse(channel); slackTs.parse(ts);
    if (extra.length || channel !== selection.sourceId || !inDay(new Date(Number(ts) * 1000).toISOString(), selection.date)) fail('The Slack source changed.');
    const url = new URL(item.sourceUrl);
    if (url.hostname !== 'app.slack.com' || !url.pathname.endsWith(`/thread/${channel}-${ts}`)) fail('The Slack source link changed.');
    if (id === 'slack-monday-intake' && !item.title.endsWith(` [Slack ${item.id}]`)) fail('The atomic Slack title marker changed.');
  } else if (id === 'gmail-notion-inbox' || starredImport(id)) {
    gmailId.parse(item.id);
    if (item.sourceUrl !== `https://mail.google.com/mail/u/0/#all/${item.id}` || (id === 'gmail-notion-inbox' && !item.title.includes(searchKey(id, selection, item)))) fail('The Gmail source changed.');
    if (id === 'gmail-monday-items' && !item.title.endsWith(` [Gmail ${item.id}]`)) fail('The atomic Gmail title marker changed.');
  } else if (id === 'hubspot-gmail-followup') {
    numericId.parse(item.id); emailSchema.parse(item.recipient);
  } else if (item.id !== selection.sourceId) fail('The selected daily source changed.');
  if (id === 'calendar-notion-prep' && !item.title.includes(selection.date)) fail('The calendar search key changed.');
  return item;
}

async function match(id: AutomationId, selection: AutomationSelection, item: AutomationItem, tokens: Tokens, assertActive: () => void): Promise<Resource | undefined> {
  const taskProvider = adapters[id][1];
  if (taskProvider === 'asana' || taskProvider === 'monday') return matchTask(taskProvider, selection.destinationId, item, tokens, assertActive);
  if (adapters[id][1] === 'notion') {
    const data = notionResults.parse(await notion(tokens, 'search', assertActive, jsonPost({ query: searchKey(id, selection, item), page_size: 100, filter: { property: 'object', value: 'page' } })));
    for (const candidate of data.results) {
      if (candidate.archived || candidate.in_trash || candidate.parent.type !== 'page_id' || !candidate.parent.page_id || normalizePage(candidate.parent.page_id) !== normalizePage(selection.destinationId)) continue;
      const current = notionChildPage(await notion(tokens, `pages/${candidate.id}`, assertActive), selection.destinationId);
      if (!current) continue;
      const blocks = z.object({ results: z.array(z.object({ type: z.string(), ...activeFlags, paragraph: z.object({ rich_text: z.array(z.object({ plain_text: text })).max(100) }).optional() }).superRefine((block, ctx) => {
        if (block.type === 'paragraph' && !block.paragraph) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Missing paragraph' });
      })).max(100), has_more: z.boolean() }).parse(await notion(tokens, `blocks/${candidate.id}/children?page_size=100`, assertActive));
      if (blocks.results.some((block) => block.type === 'paragraph' && !block.archived && !block.in_trash && block.paragraph?.rich_text.map((part) => part.plain_text).join('') === item.marker)) return current;
      complete(blocks.has_more);
    }
    complete(data.has_more); return undefined;
  }
  if (adapters[id][1] === 'linear') {
    const issue = z.object({ id: z.string().uuid(), title: z.string().min(1).max(500), url: linkSchema.refine((url) => new URL(url).hostname === 'linear.app'), description: text.nullable(), team: z.object({ id: z.string().uuid() }), archivedAt: z.string().nullable() });
    const { value } = await request('linear', tokens, 'graphql', assertActive, jsonPost({
      query: 'query AutomationMatches($team: ID!, $marker: String!) { issues(first: 100, filter: { team: { id: { eq: $team } }, description: { contains: $marker } }) { nodes { id title url description team { id } archivedAt } pageInfo { hasNextPage } } }',
      variables: { team: selection.destinationId, marker: item.marker },
    }));
    const issues = z.object({ data: z.object({ issues: z.object({ nodes: z.array(issue).max(100), pageInfo }) }) }).parse(value).data.issues;
    const found = issues.nodes.find((issue) => issue.team.id === selection.destinationId && !issue.archivedAt && issue.description && exactLine(issue.description, item.marker));
    if (found) return { id: found.id, title: found.title, url: found.url };
    complete(issues.pageInfo.hasNextPage); return undefined;
  }
  if (id === 'github-slack-digest') {
    const auth = await slackIdentity(tokens, assertActive);
    const { value } = await request('slack', tokens, `conversations.history?channel=${channelId.parse(selection.destinationId)}&limit=100`, assertActive);
    const data = slackHistory.parse(value);
    const found = data.messages.find((message) => message.user === auth.user_id && !message.bot_id && exactLine(message.text, item.marker));
    if (found) return { id: found.ts, title: item.title, url: slackUrl(auth.team_id, selection.destinationId, found.ts) };
    completeSlack(data); return undefined;
  }
  // Search all drafts, not a provider full-text query: punctuation/tokenization cannot
  // silently miss our marker. Never read or write sent mail, never use a send endpoint.
  const { value } = await request('gmail', tokens, 'drafts?maxResults=100', assertActive);
  const data = z.object({ drafts: z.array(z.object({ id: draftId, message: z.object({ id: gmailId }) })).max(100).optional(), resultSizeEstimate: z.number().int().nonnegative(), ...googlePaging }).parse(value);
  if (!data.drafts && data.resultSizeEstimate !== 0) fail('Gmail returned an incomplete draft listing.');
  for (const draft of data.drafts ?? []) {
    const response = await request('gmail', tokens, `drafts/${encode(draft.id)}?format=raw`, assertActive);
    const current = z.object({ id: draftId, message: z.object({ id: gmailId, raw: z.string().min(1).max(2_000_000).regex(/^[A-Za-z0-9_-]+={0,2}$/) }) }).parse(response.value);
    if (current.id !== draft.id || current.message.id !== draft.message.id) permissions('gmail');
    if (draftHasMarker(current.message.raw, item.marker)) return { id: current.id, title: item.title, url: `https://mail.google.com/mail/u/0/#drafts/${current.message.id}` };
  }
  complete(data.nextPageToken); complete(data.resultSizeEstimate > 100); return undefined;
}
function draftHasMarker(raw: string, marker: string) {
  // Gmail-created drafts can be multipart/alternative with a plain-text sibling.
  // Parse bounded MIME parts locally; never fetch attachments or external content.
  let parts = 0;
  const read = (message: string, depth: number): string[] => {
    if (++parts > 100 || depth > 10) fail('A Gmail draft exceeds the MIME safety bound. Review drafts before brewing.');
    message = message.replaceAll('\r\n', '\n');
    const split = message.indexOf('\n\n');
    if (split < 0) fail('A Gmail draft could not be decoded safely. Review drafts before brewing.');
    const headers = message.slice(0, split).replace(/\n[ \t]+/g, ' ');
    const type = /^Content-Type:\s*([^\n]+)/im.exec(headers)?.[1] || 'text/plain';
    const encoding = /^Content-Transfer-Encoding:\s*([^\n]+)/im.exec(headers)?.[1].trim().toLowerCase() || '7bit';
    let body = message.slice(split + 2);
    if (encoding === 'base64') {
      const compact = body.replace(/\s/g, '');
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.replace(/=+$/, '').length % 4 === 1) fail('A Gmail draft could not be decoded safely.');
      body = Buffer.from(compact, 'base64').toString('utf8');
    } else if (encoding === 'quoted-printable') {
      body = body.replace(/=\n/g, '');
      if (/=(?![a-f0-9]{2})/i.test(body)) fail('A Gmail draft could not be decoded safely.');
      body = body.replace(/=([a-f0-9]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    } else if (!['7bit', '8bit', 'binary'].includes(encoding)) fail('A Gmail draft has unsupported encoding. Review drafts before brewing.');
    if (/^multipart\/(?:alternative|mixed|related)(?:;|$)/i.test(type)) {
      const boundary = /(?:^|;)\s*boundary=(?:"([^"\r\n]{1,200})"|([^;\s]{1,200}))/i.exec(type);
      if (!boundary) fail('A Gmail draft has an incomplete MIME boundary.');
      const delimiter = `--${boundary[1] || boundary[2]}`;
      const lines = body.replaceAll('\r\n', '\n').split('\n');
      const children: string[] = [];
      let current: string[] | undefined;
      let closed = false;
      for (const line of lines) {
        if (line.trimEnd() === delimiter || line.trimEnd() === `${delimiter}--`) {
          if (current) children.push(current.join('\n'));
          if (line.trimEnd() === `${delimiter}--`) { closed = true; break; }
          current = [];
        } else if (current) current.push(line);
      }
      if (!closed || !children.length) fail('A Gmail draft has incomplete MIME parts.');
      const content = children.flatMap((child) => read(child, depth + 1));
      if (!content.length) fail('A Gmail draft has no readable plain-text part. Review drafts before brewing.');
      return content;
    }
    if (/^Content-Disposition:\s*attachment(?:;|$)/im.test(headers)) return [];
    if (/^text\/plain(?:;|$)/i.test(type)) return [body];
    if (/^text\/html(?:;|$)/i.test(type)) return [];
    fail('A Gmail draft uses unsupported MIME formatting. Review drafts before brewing.');
  };
  const content = read(Buffer.from(raw, 'base64url').toString('utf8'), 0);
  if (!content.length) fail('A Gmail draft has no readable plain-text part. Review drafts before brewing.');
  return content.some((body) => exactLine(body, marker));
}

export async function previewAutomation(id: AutomationId, selection: AutomationSelection, tokens: Tokens, assertActive: () => void): Promise<AutomationItem[]> {
  return safe(async () => {
    const { source } = await verify(id, selection, tokens, assertActive);
    const items = await candidates(id, selection, source, tokens, assertActive);
    const result: AutomationItem[] = [];
    const ids = new Set<string>();
    for (const item of items) {
      reviewed(id, selection, item);
      if (ids.has(item.id)) fail('The provider returned duplicate source IDs. Take a fresh preview.');
      ids.add(item.id);
      const existing = await match(id, selection, item, tokens, assertActive);
      result.push(existing ? { ...item, action: 'skip', existing } : item);
    }
    assertActive(); return result;
  });
}
export async function findAutomationMatch(id: AutomationId, selection: AutomationSelection, item: AutomationItem, tokens: Tokens, assertActive: () => void): Promise<Resource | undefined> {
  return safe(async () => { await verify(id, selection, tokens, assertActive); return match(id, selection, reviewed(id, selection, item), tokens, assertActive); });
}
// Optional duplicate notification preserves the Resource-returning API while letting
// callers distinguish a last-moment duplicate from a confirmed write. No retries.
export async function createAutomationItem(id: AutomationId, selection: AutomationSelection, value: AutomationItem, tokens: Tokens, assertActive: () => void, options?: { onDuplicate?: (resource: Resource) => void }): Promise<Resource> {
  return safe(async () => {
    const { source } = await verify(id, selection, tokens, assertActive);
    const item = reviewed(id, selection, value);
    const existing = await match(id, selection, item, tokens, assertActive);
    if (existing) { options?.onDuplicate?.(existing); return existing; }
    if (item.action !== 'create') fail('A previously matched item changed. Take a fresh preview before creating a replacement.');
    if (slackImport(id)) {
      const auth = await slackIdentity(tokens, assertActive);
      const [channel, ts] = item.id.split(':');
      if (item.sourceUrl !== slackUrl(auth.team_id, channel, ts)) fail('The approved Slack workspace link changed. Take a fresh preview.');
    }
    const taskProvider = adapters[id][1];
    if (taskProvider === 'asana' || taskProvider === 'monday') return createTask(taskProvider, selection.destinationId, item, tokens, assertActive);
    if (id === 'github-slack-digest' || id === 'calendar-notion-prep') {
      if (item.sourceUrl !== source.url) fail('The selected source link changed. Take a fresh preview.');
    }
    if (adapters[id][1] === 'notion') {
      const paragraph = (content: string) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content } }] } });
      // Marker is always the first paragraph. Split content at Notion's 2000-char
      // rich-text limit without losing any reviewed text; cap the request at 100 blocks.
      const content = item.body.slice(item.marker.length + 2);
      const chunks = content.match(/[\s\S]{1,1900}/g) ?? [];
      const response = await notion(tokens, 'pages', assertActive, jsonPost({ parent: { page_id: pageIdSchema.parse(selection.destinationId) }, properties: { title: { title: [{ text: { content: item.title } }] } }, children: [paragraph(item.marker), ...chunks.map(paragraph)] }));
      const page = notionChildPage(response, selection.destinationId);
      if (!page) fail('Notion did not confirm an active page in the approved destination. Check Notion before retrying.');
      return page;
    }
    if (adapters[id][1] === 'linear') {
      const { value } = await request('linear', tokens, 'graphql', assertActive, jsonPost({
        query: 'mutation AutomationCreate($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id title url team { id } description } } }',
        variables: { input: { teamId: z.string().uuid().parse(selection.destinationId), title: item.title, description: item.body } },
      }));
      const created = z.object({ data: z.object({ issueCreate: z.object({ success: z.literal(true), issue: z.object({ id: z.string().uuid(), title: z.string().min(1).max(500), url: linkSchema.refine((url) => new URL(url).hostname === 'linear.app'), team: z.object({ id: z.string().uuid() }), description: text }) }) }) }).parse(value).data.issueCreate.issue;
      if (created.team.id !== selection.destinationId || !exactLine(created.description, item.marker)) fail('Linear did not confirm the approved team and source marker. Check Linear before retrying.');
      return { id: created.id, title: created.title, url: created.url };
    }
    if (id === 'github-slack-digest') {
      const auth = await slackIdentity(tokens, assertActive);
      const { value } = await request('slack', tokens, 'chat.postMessage', assertActive, jsonPost({ channel: channelId.parse(selection.destinationId), text: item.body, mrkdwn: false, parse: 'none', link_names: false, unfurl_links: false, unfurl_media: false }));
      const created = z.object({ channel: channelId, ts: slackTs, message: slackMessage }).parse(value);
      if (created.channel !== selection.destinationId || created.message.ts !== created.ts || created.message.user !== auth.user_id || !exactLine(created.message.text, item.marker)) fail('Slack did not confirm the approved channel and marker. Check Slack before retrying.');
      return { id: created.ts, title: item.title, url: slackUrl(auth.team_id, created.channel, created.ts) };
    }
    const response = await request('hubspot', tokens, `crm/v3/objects/deals/${numericId.parse(item.id)}?properties=dealname,pipeline,dealstage,hs_next_activity_date,amount`, assertActive);
    const deal = dealSchema.parse(response.value);
    const recipient = await dealRecipient(item.id, tokens, assertActive);
    const portal = await hubspotPortal(tokens, assertActive);
    if (deal.id !== item.id || !due(deal, selection) || !recipient || recipient !== item.recipient || item.sourceUrl !== dealUrl(portal, item.id)) fail('The deal or actual recipient changed. Take a fresh preview before drafting.');
    const subject = Buffer.from(line(item.title, 180), 'utf8').toString('base64');
    // MIME body is encoded so record content cannot inject headers or recipients.
    const body = Buffer.from(item.body.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').match(/.{1,76}/g)?.join('\r\n') || '';
    const raw = Buffer.from(`To: ${emailSchema.parse(recipient)}\r\nSubject: =?UTF-8?B?${subject}?=\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${body}`, 'utf8').toString('base64url');
    const created = await request('gmail', tokens, 'drafts', assertActive, jsonPost({ message: { raw } }));
    const draft = z.object({ id: draftId, message: z.object({ id: gmailId, labelIds: z.array(z.string()).optional() }) }).parse(created.value);
    let labels = draft.message.labelIds;
    // Some create responses contain only draft/message IDs. Retrieve metadata from
    // that same draft rather than guessing that an incomplete response means success.
    if (!labels) {
      const response = await request('gmail', tokens, `drafts/${encode(draft.id)}?format=metadata`, assertActive);
      const current = z.object({ id: draftId, message: z.object({ id: gmailId, labelIds: z.array(z.string()) }) }).parse(response.value);
      if (current.id !== draft.id || current.message.id !== draft.message.id) fail('Gmail did not confirm the created draft. Check Gmail before retrying.');
      labels = current.message.labelIds;
    }
    if (!labels.includes('DRAFT') || labels.includes('SENT')) fail('Gmail did not confirm a draft-only write. Check Gmail before retrying.');
    return { id: draft.id, title: item.title, url: `https://mail.google.com/mail/u/0/#drafts/${draft.message.id}` };
  });
}