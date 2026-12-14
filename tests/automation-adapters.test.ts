import { Buffer } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAutomationItem, findAutomationMatch, listAutomationResources, previewAutomation, verifyAutomationResources, type AutomationId, type AutomationItem, type AutomationSelection, type Tokens } from '../src/utils/automation-adapters';

const parent = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const childId = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const otherParent = 'cccccccc-cccc-4ccc-accc-cccccccccccc';
// RFC 9562 variant bits: Zod 4 deliberately rejects the old d/e variants.
const team = 'dddddddd-dddd-4ddd-addd-dddddddddddd';
const issueId = 'eeeeeeee-eeee-4eee-aeee-eeeeeeeeeeee';
const date = '2026-12-06';
const ts = '1796518800.123456'; // 2026-12-06 01:00 UTC
const tokens: Tokens = { slack: 'xoxp-user-token', github: 'github-user-token', calendar: 'calendar-user-token', gmail: 'gmail-user-token', hubspot: 'hubspot-user-token', notion: 'notion-user-token', linear: 'linear-user-token' };
// Original six fixtures stay unchanged; task-providers covers the two task APIs.
const selections: Record<Exclude<AutomationId, 'gmail-asana-tasks' | 'gmail-monday-items' | 'slack-asana-intake' | 'slack-monday-intake'>, AutomationSelection> = {
  'slack-linear-intake': { sourceId: 'C123', destinationId: team, date },
  'github-slack-digest': { sourceId: '42', destinationId: 'C456', date },
  'calendar-notion-prep': { sourceId: 'primary@example.com', destinationId: parent, date },
  'gmail-notion-inbox': { sourceId: 'INBOX', destinationId: parent, date },
  'hubspot-gmail-followup': { sourceId: 'default', destinationId: 'drafts', date },
  'gmail-linear-tasks': { sourceId: 'STARRED', destinationId: team, date },
};
const ids = Object.keys(selections) as Array<keyof typeof selections>;
const json = (value: unknown, status = 200, headers: HeadersInit = {}) => new Response(JSON.stringify(value), { status, headers });
const page = (id = parent, parentId = otherParent, extra: Record<string, unknown> = {}) => ({
  object: 'page', id, archived: false, in_trash: false, parent: { type: 'page_id', page_id: parentId },
  properties: { title: { type: 'title', title: [{ plain_text: 'Brew desk' }] } }, ...extra,
});
const channel = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id === 'C123' ? 'intake' : 'daily', is_member: true, is_archived: false, is_channel: true, is_im: false, is_mpim: false, ...extra });
const paragraph = (marker: string, extra: Record<string, unknown> = {}) => ({ type: 'paragraph', paragraph: { rich_text: [{ plain_text: marker }] }, ...extra });
const deal = (extra: Record<string, unknown> = {}) => ({ id: '123', archived: false, properties: { dealname: 'Acme renewal', pipeline: 'default', dealstage: 'qualifiedtobuy', hs_next_activity_date: '2026-12-06T12:00:00.000Z', amount: '1500' }, ...extra });
const mime = (body: string, encoding = '8bit') => Buffer.from(`To: contact@example.com\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: ${encoding}\r\n\r\n${encoding === 'base64' ? Buffer.from(body).toString('base64') : body}`).toString('base64url');
type Interceptor = (url: URL, init: RequestInit, body: any) => Response | undefined | Promise<Response | undefined>;

function providerMock(intercept?: Interceptor) {
  const fetch = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const override = await intercept?.(url, init, body);
    if (override) return override;
    const path = url.pathname;
    if (url.hostname === 'slack.com') {
      if (path.endsWith('/auth.test')) return json({ ok: true, user_id: 'U123', team_id: 'T123' });
      if (path.endsWith('/conversations.list')) return json({ ok: true, channels: [channel('C123'), channel('C456'), channel('C789', { is_member: false })], response_metadata: { next_cursor: '' } });
      if (path.endsWith('/conversations.info')) return json({ ok: true, channel: channel(url.searchParams.get('channel')!) });
      if (path.endsWith('/users.info')) return json({ ok: true, user: { id: url.searchParams.get('user'), is_bot: false, is_app_user: false } });
      if (path.endsWith('/conversations.history')) return json({ ok: true, has_more: false, messages: url.searchParams.get('channel') === 'C123' ? [{ type: 'message', user: 'U234', ts, text: '<@U123> Please investigate checkout\nReported by a customer.' }, { type: 'message', bot_id: 'B123', user: 'U345', ts: '1796518801.000000', text: 'Bot report' }, { type: 'message', user: 'U234', subtype: 'channel_join', ts: '1796518802.000000', text: 'joined' }] : [] });
      if (path.endsWith('/chat.postMessage')) return json({ ok: true, channel: body.channel, ts, message: { type: 'message', user: 'U123', ts, text: body.text } });
    }
    if (url.hostname === 'api.linear.app') {
      if (body.query.includes('AutomationTeams')) return json({ data: { teams: { nodes: [{ id: team, name: 'Product' }], pageInfo: { hasNextPage: false } } } });
      if (body.query.includes('AutomationMatches')) return json({ data: { issues: { nodes: [], pageInfo: { hasNextPage: false } } } });
      if (body.query.includes('AutomationCreate')) return json({ data: { issueCreate: { success: true, issue: { id: issueId, title: body.variables.input.title, description: body.variables.input.description, url: 'https://linear.app/acme/issue/PRD-1', team: { id: body.variables.input.teamId } } } } });
    }
    if (url.hostname === 'api.github.com') {
      if (path === '/user/repos') return json([{ id: 42, full_name: 'acme/shop', permissions: { pull: true } }]);
      if (path === '/search/issues') return json({ total_count: 1, incomplete_results: false, items: [{ number: 7 }] });
      if (path === '/repos/acme/shop/pulls/7') return json({ number: 7, title: 'Fix checkout <@here>', merged_at: '2026-12-06T09:00:00Z', base: { repo: { id: 42 } }, html_url: 'javascript:private-data' });
      if (path === '/repos/acme/shop/releases') return json([{ id: 50, tag_name: 'v1.0', name: 'Cozy release', published_at: '2026-12-06T11:00:00Z', draft: false }, { id: 51, tag_name: 'draft', name: 'Not published', published_at: null, draft: true }]);
    }
    if (url.hostname === 'www.googleapis.com') {
      if (path.endsWith('/calendarList')) return json({ items: [{ id: 'primary@example.com', summary: 'Work calendar', accessRole: 'owner' }, { id: 'freebusy@example.com', summary: 'Only busy', accessRole: 'freeBusyReader' }] });
      if (path.endsWith('/events')) return json({ items: [{ id: 'event1', status: 'confirmed', summary: 'Planning', description: '<p>Review the supplied release agenda</p>', location: 'Room 1', start: { dateTime: '2026-12-06T09:00:00Z' }, end: { dateTime: '2026-12-06T10:00:00Z' } }, { id: 'event2', status: 'confirmed', summary: 'Away', start: { date }, end: { date: '2026-12-07' } }] });
    }
    if (url.hostname === 'api.notion.com') {
      if (path.endsWith('/search')) return json({ results: body.query ? [] : [page()], has_more: false, next_cursor: null });
      if (path.startsWith('/v1/pages/') && init.method !== 'POST') return json(page(path.split('/').at(-1)!, parent));
      if (path === '/v1/pages' && init.method === 'POST') return json(page(childId, body.parent.page_id, { properties: { title: { type: 'title', title: [{ plain_text: body.properties.title.title[0].text.content }] } } }));
      if (path.startsWith('/v1/blocks/')) return json({ results: [], has_more: false });
    }
    if (url.hostname === 'gmail.googleapis.com') {
      if (path.endsWith('/profile')) return json({ emailAddress: 'owner@example.com' });
      if (path.endsWith('/labels')) return json({ labels: [{ id: 'INBOX', name: 'INBOX', type: 'system' }, { id: 'STARRED', name: 'STARRED', type: 'system' }, { id: 'Label_1', name: 'Important receipts', type: 'user' }] });
      if (path.endsWith('/messages')) return json({ messages: [{ id: '18cabc123' }], resultSizeEstimate: 1 });
      if (path.endsWith('/messages/18cabc123')) return json({ id: '18cabc123', labelIds: ['INBOX', 'STARRED', 'Label_1'], internalDate: '1796518800000', snippet: 'Please review the attached invoice.', payload: { headers: [{ name: 'Subject', value: 'Invoice — café' }, { name: 'From', value: 'Vendor <vendor@example.com>' }, { name: 'To', value: 'owner@example.com' }, { name: 'Date', value: 'Sun, 6 Dec 2026 01:00:00 +0000' }] } });
      if (path.endsWith('/drafts') && init.method === 'POST') return json({ id: 'r123', message: { id: '18cd123', threadId: '18cd123', labelIds: ['DRAFT'] } });
      if (path.endsWith('/drafts')) return json({ drafts: [], resultSizeEstimate: 0 });
    }
    if (url.hostname === 'api.hubapi.com') {
      if (path.endsWith('/pipelines/deals')) return json({ results: [{ id: 'default', label: 'Sales Pipeline' }] });
      if (path.endsWith('/deals/search')) return json({ results: [deal()], total: 1 });
      if (path.endsWith('/account-info/v3/details')) return json({ portalId: 900 });
      if (path.endsWith('/associations/contacts')) return json({ results: [{ toObjectId: 234, associationTypes: [{ category: 'HUBSPOT_DEFINED', typeId: 3 }] }] });
      if (path.endsWith('/contacts/234')) return json({ id: '234', archived: false, properties: { email: 'contact@example.com' } });
      if (path.endsWith('/deals/123')) return json(deal());
    }
    throw new Error(`Unexpected mocked request: ${url}`);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
const posts = (fetch: ReturnType<typeof providerMock>) => fetch.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url, init]) => ({ url: String(url), body: JSON.parse(String(init?.body)) }));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('six deterministic hosted adapters', () => {
  it.each(ids)('%s lists authorized choices, previews, and writes successfully', async (id) => {
    const fetch = providerMock();
    const selection = selections[id];
    expect((await listAutomationResources(id, 'source', tokens)).some((resource) => resource.id === selection.sourceId)).toBe(true);
    expect((await listAutomationResources(id, 'destination', tokens)).some((resource) => resource.id === selection.destinationId)).toBe(true);
    await verifyAutomationResources(id, selection, tokens, () => {});
    const [item] = await previewAutomation(id, selection, tokens, () => {});
    expect(item.action).toBe('create');
    expect(item.body.startsWith(`${item.marker}\n\n`)).toBe(true);
    expect(await findAutomationMatch(id, selection, item, tokens, () => {})).toBeUndefined();
    const created = await createAutomationItem(id, selection, item, tokens, () => {});
    expect(created.id).toBeTruthy(); expect(created.url).toMatch(/^https:\/\//);
    const requests = fetch.mock.calls.map(([url, init]) => ({ url: new URL(String(url)), init }));
    const allowedOrigins = ['https://slack.com', 'https://api.github.com', 'https://www.googleapis.com', 'https://gmail.googleapis.com', 'https://api.hubapi.com', 'https://api.linear.app', 'https://api.notion.com'];
    for (const request of requests) {
      expect(allowedOrigins).toContain(request.url.origin);
      expect(request.init?.signal).toBeInstanceOf(AbortSignal);
      expect(request.init?.redirect).toBe('error');
      expect(request.init?.cache).toBe('no-store');
      const auth = (request.init?.headers as Record<string, string>).Authorization;
      expect(Object.values(tokens).some((token) => auth === `Bearer ${token}`)).toBe(true);
      expect(request.url.pathname).not.toMatch(/send|chat\/completions|responses/);
    }
  });

  it('Slack intake is latest ten human messages, with full verbatim message and stable channel+timestamp marker', async () => {
    const fetch = providerMock();
    const items = await previewAutomation('slack-linear-intake', selections['slack-linear-intake'], tokens, () => {});
    expect(items).toHaveLength(1);
    expect(items[0].marker).toBe(`PotionDex slack-linear-intake: C123:${ts}`);
    expect(items[0].title).toBe('Please investigate checkout Reported by a customer.');
    expect(items[0].body).toContain('<@U123> Please investigate checkout\nReported by a customer.');
    const history = fetch.mock.calls.find(([url]) => String(url).includes('conversations.history'))!;
    const params = new URL(String(history[0])).searchParams;
    expect(params.get('limit')).toBe('10'); expect(params.get('oldest')).toBe('1796515200'); expect(params.get('latest')).toBe('1796601600');
    await createAutomationItem('slack-linear-intake', selections['slack-linear-intake'], items[0], tokens, () => {});
    const write = posts(fetch).find((request) => request.body.query?.includes('AutomationCreate'))!;
    expect(write.body.variables.input).toEqual({ teamId: team, title: items[0].title, description: items[0].body });
  });

  it('GitHub digest combines only merged PRs and published releases in the UTC day, posts bounded plain text without mentions/unfurls', async () => {
    const fetch = providerMock();
    const [item] = await previewAutomation('github-slack-digest', selections['github-slack-digest'], tokens, () => {});
    expect(item.marker).toBe(`PotionDex github-slack-digest: 42:${date}`);
    expect(item.body).toContain('Merged PR #7: Fix checkout'); expect(item.body).toContain('Release: Cozy release');
    expect(item.body).not.toContain('javascript:'); expect(item.body).not.toContain('@here'); expect(item.body).not.toContain('Not published');
    const search = fetch.mock.calls.find(([url]) => String(url).includes('/search/issues'))!;
    expect(new URL(String(search[0])).searchParams.get('q')).toBe(`repo:acme/shop is:pr is:merged merged:${date}`);
    await createAutomationItem('github-slack-digest', selections['github-slack-digest'], item, tokens, () => {});
    expect(posts(fetch).find((request) => request.url.endsWith('chat.postMessage'))?.body).toMatchObject({ channel: 'C456', text: item.body, mrkdwn: false, parse: 'none', link_names: false, unfurl_links: false, unfurl_media: false });
  });

  it('calendar creates one daily page, supplied agenda only and an explicit blank preparation template', async () => {
    const fetch = providerMock();
    const [item] = await previewAutomation('calendar-notion-prep', selections['calendar-notion-prep'], tokens, () => {});
    expect(item.marker).toBe(`PotionDex calendar-notion-prep: primary@example.com:${date}`);
    expect(item.title).toContain(date); expect(item.body).toContain('Review the supplied release agenda'); expect(item.body).toContain('No agenda supplied.');
    expect(item.body).toContain('Blank preparation questions — fill in yourself:'); expect(item.body).toContain('Notes (not generated):');
    const events = fetch.mock.calls.find(([url]) => String(url).includes('/events?'))!;
    const url = new URL(String(events[0])); expect(url.pathname).toContain('primary%40example.com');
    expect(url.searchParams.get('timeMin')).toBe(`${date}T00:00:00.000Z`); expect(url.searchParams.get('singleEvents')).toBe('true');
    await createAutomationItem('calendar-notion-prep', selections['calendar-notion-prep'], item, tokens, () => {});
    const write = posts(fetch).find((request) => request.url.endsWith('/v1/pages'))!;
    expect(write.body.parent.page_id).toBe(parent);
    expect(write.body.children[0].paragraph.rich_text[0].text.content).toBe(item.marker);
  });

  it('Gmail uses the selected label, max10 metadata/snippets and searchable stable-ID titles without inferred tasks', async () => {
    const fetch = providerMock();
    const selection = { ...selections['gmail-notion-inbox'], sourceId: 'Label_1' };
    const [item] = await previewAutomation('gmail-notion-inbox', selection, tokens, () => {});
    expect(item.marker).toBe('PotionDex gmail-notion-inbox: 18cabc123');
    expect(item.title).toContain('Gmail 18cabc123'); expect(item.body).toContain('From: Vendor'); expect(item.body).toContain('Provided snippet (not an inferred task list)');
    expect(item.sourceUrl).toBe('https://mail.google.com/mail/u/0/#all/18cabc123');
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('messages?labelIds=Label_1&maxResults=10'))).toBe(true);
    expect(fetch.mock.calls.some(([url]) => String(url).includes('format=metadata&metadataHeaders=Subject'))).toBe(true);
    expect(posts(fetch).filter((request) => request.url.endsWith('/search') && request.body.query).map((request) => request.body.query)).toEqual(['Gmail 18cabc123']);
    await createAutomationItem('gmail-notion-inbox', selection, item, tokens, () => {});
    const write = posts(fetch).find((request) => request.url.endsWith('/v1/pages'))!;
    expect(write.body.children[0].paragraph.rich_text[0].text.content).toBe(item.marker);
  });

  it('HubSpot selects due deals in the chosen pipeline, uses a real associated email and writes only a MIME-encoded draft', async () => {
    const fetch = providerMock();
    expect(await listAutomationResources('hubspot-gmail-followup', 'destination', tokens)).toEqual([{ id: 'drafts', title: 'Gmail drafts — never sent' }]);
    const [item] = await previewAutomation('hubspot-gmail-followup', selections['hubspot-gmail-followup'], tokens, () => {});
    expect(item.marker).toBe(`PotionDex hubspot-gmail-followup: 123:${date}`); expect(item.recipient).toBe('contact@example.com');
    expect(item.sourceUrl).toBe('https://app.hubspot.com/contacts/900/record/0-3/123');
    const search = posts(fetch).find((request) => request.url.endsWith('/deals/search'))!;
    expect(search.body.limit).toBe(10); expect(search.body.filterGroups[0].filters).toContainEqual({ propertyName: 'pipeline', operator: 'EQ', value: 'default' });
    expect(search.body.filterGroups[0].filters).toContainEqual({ propertyName: 'hs_next_activity_date', operator: 'LTE', value: '1796601599999' });
    await createAutomationItem('hubspot-gmail-followup', selections['hubspot-gmail-followup'], item, tokens, () => {});
    const writes = posts(fetch).filter((request) => request.url.includes('gmail.googleapis.com'));
    expect(writes).toHaveLength(1); expect(writes[0].url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/drafts');
    const decoded = Buffer.from(writes[0].body.message.raw, 'base64url').toString('utf8');
    expect(decoded).toContain('To: contact@example.com\r\n'); expect(decoded).toContain('Content-Transfer-Encoding: base64');
    const decodedBody = Buffer.from(decoded.split('\r\n\r\n')[1].replace(/\s/g, ''), 'base64').toString('utf8');
    expect(decodedBody).toContain(item.marker); expect(decodedBody).toContain('Recorded amount: 1500');
  });
});

describe('Starred → Started provider contracts', () => {
  const id = 'gmail-linear-tasks';
  const selection = selections[id];
  it('offers only actual STARRED/user labels, without narrowing the original Gmail inbox flow', async () => {
    providerMock();
    expect((await listAutomationResources(id, 'source', tokens)).map((item) => item.id)).toEqual(['STARRED', 'Label_1']);
    expect((await listAutomationResources('gmail-notion-inbox', 'source', tokens)).map((item) => item.id)).toContain('INBOX');
    await expect(previewAutomation(id, { ...selection, sourceId: 'INBOX' }, tokens, () => {})).rejects.toThrow('Gmail access');
    await expect(previewAutomation(id, { ...selection, sourceId: 'Label_fake' }, tokens, () => {})).rejects.toThrow('Gmail access');
  });
  it.each(['STARRED', 'Label_1'])('reads at most ten %s messages with metadata only, preserves facts and date-independent markers', async (sourceId) => {
    const fetch = providerMock();
    const selected = { ...selection, sourceId };
    const [item] = await previewAutomation(id, selected, tokens, () => {});
    expect(item.title).toBe('Invoice — café');
    expect(item.body).toContain('From: Vendor <vendor@example.com>');
    expect(item.body).toContain('To: owner@example.com');
    expect(item.body).toContain('Received timestamp (milliseconds): 1796518800000');
    expect(item.body).toContain('Provided snippet (not an inferred task list):\nPlease review the attached invoice.');
    expect(item.marker).toBe('PotionDex gmail-linear-tasks: 18cabc123');
    const [later] = await previewAutomation(id, { ...selected, date: '2027-01-01' }, tokens, () => {});
    expect(later).toEqual(item);
    const reads = fetch.mock.calls.filter(([url]) => String(url).includes('gmail.googleapis.com')).map(([url]) => new URL(String(url)));
    expect(reads.find((url) => url.pathname.endsWith('/messages'))?.searchParams.toString()).toBe(`labelIds=${sourceId}&maxResults=10`);
    expect(reads.find((url) => url.pathname.endsWith('/18cabc123'))?.searchParams.get('format')).toBe('metadata');
    fetch.mockClear();
    await createAutomationItem(id, selected, item, tokens, () => {});
    expect(posts(fetch).find((request) => request.body.query?.includes('AutomationCreate'))?.body.variables.input).toEqual({ teamId: team, title: item.title, description: item.body });
    expect(fetch.mock.calls.some(([url]) => /\/messages|\/drafts|\/send|\/modify/.test(new URL(String(url)).pathname))).toBe(false);
    expect(fetch.mock.calls.filter(([url]) => String(url).includes('gmail.googleapis.com')).every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  });
  it.each(['removed-label', 'wrong-id', 'missing-labels', 'too-many', 'duplicate-ids'])('fails closed on %s source responses', async (kind) => {
    providerMock((url) => {
      if (url.pathname.endsWith('/messages') && ['too-many', 'duplicate-ids'].includes(kind)) return json({ messages: Array.from({ length: kind === 'too-many' ? 11 : 2 }, () => ({ id: '18cabc123' })), resultSizeEstimate: 11 });
      if (url.pathname.endsWith('/messages/18cabc123') && !['too-many', 'duplicate-ids'].includes(kind)) return json({ id: kind === 'wrong-id' ? 'abcdef' : '18cabc123', ...(kind === 'missing-labels' ? {} : { labelIds: ['INBOX'] }), internalDate: '1796518800000', snippet: 'Actual snippet', payload: { headers: [] } });
    });
    await expect(previewAutomation(id, selection, tokens, () => {})).rejects.toThrow();
  });
  it.each(['', '   ', 'x'.repeat(250), 'x'.repeat(1200)])('discloses missing or truncated subject titles without inventing actions (%j)', async (subject) => {
    providerMock((url) => url.pathname.endsWith('/messages/18cabc123') ? json({ id: '18cabc123', labelIds: ['STARRED'], internalDate: '1796518800000', snippet: '', payload: { headers: [{ name: 'Subject', value: subject }] } }) : undefined);
    const [item] = await previewAutomation(id, selection, tokens, () => {});
    expect(item.title).toBe(subject.trim() ? subject.slice(0, 200) : '(not supplied)');
    expect(item.body).toContain(subject.trim() ? 'Subject truncated to 200 characters' : 'Missing subject fallback');
    expect(item.body).toContain(`Subject: ${subject.trim() || '(not supplied)'}`);
    expect(item.body).toContain('From: (not supplied)');
  });
  it.each(['(not supplied)', 'Review <proposal> & later'])('preserves literal header/snippet text and does not misreport an actual subject as missing (%s)', async (subject) => {
    providerMock((url) => url.pathname.endsWith('/messages/18cabc123') ? json({ id: '18cabc123', labelIds: ['STARRED'], internalDate: '1796518800000', snippet: 'Review <proposal> & later', payload: { headers: [{ name: 'Subject', value: subject }] } }) : undefined);
    const [item] = await previewAutomation(id, selection, tokens, () => {});
    expect(item.title).toBe(subject);
    expect(item.body).toContain('Issue title: Subject header (whitespace normalized)');
    expect(item.body).toContain('Provided snippet (not an inferred task list):\nReview <proposal> & later');
  });
  it.each(['team', 'marker'])('rejects a created Linear issue with an unconfirmed %s', async (change) => {
    providerMock(); const [item] = await previewAutomation(id, selection, tokens, () => {});
    providerMock((_url, _init, body) => body?.query?.includes('AutomationCreate') ? json({ data: { issueCreate: { success: true, issue: { id: issueId, title: item.title, url: 'https://linear.app/acme/issue/PRD-1', team: { id: change === 'team' ? otherParent : team }, description: change === 'marker' ? `${item.marker}-extra` : item.body } } } }) : undefined);
    await expect(createAutomationItem(id, selection, item, tokens, () => {})).rejects.toThrow('approved team and source marker');
  });
  it('notifies race duplicates and never replaces reviewed Skips or writes on expired activity', async () => {
    providerMock(); const [item] = await previewAutomation(id, selection, tokens, () => {});
    const fetch = providerMock((_url, _init, body) => body?.query?.includes('AutomationMatches') ? json({ data: { issues: { nodes: [{ id: issueId, title: item.title, url: 'https://linear.app/acme/issue/PRD-1', team: { id: team }, archivedAt: null, description: item.body }], pageInfo: { hasNextPage: false } } } }) : undefined);
    const onDuplicate = vi.fn();
    expect(await createAutomationItem(id, selection, item, tokens, () => {}, { onDuplicate })).toMatchObject({ id: issueId });
    expect(onDuplicate).toHaveBeenCalledOnce();
    expect(posts(fetch).some((request) => request.body.query?.includes('AutomationCreate'))).toBe(false);
    providerMock();
    await expect(createAutomationItem(id, selection, { ...item, action: 'skip' }, tokens, () => {})).rejects.toThrow('previously matched');
    await expect(createAutomationItem(id, selection, item, tokens, () => { throw new Error('expired'); })).rejects.toThrow();
  });
});

describe('exact destination-scoped duplicate evidence and write rechecks', () => {
  it.each(ids)('%s marks matching preview items Skip with verified resource evidence', async (id) => {
    providerMock(); const [original] = await previewAutomation(id, selections[id], tokens, () => {});
    providerMock((url, _, body) => {
      if (url.pathname === '/v1/search' && body.query) return json({ results: [page(childId, parent)], has_more: false });
      if (url.pathname === `/v1/blocks/${childId}/children`) return json({ results: [paragraph(original.marker)], has_more: false });
      if (body?.query?.includes('AutomationMatches')) return json({ data: { issues: { nodes: [{ id: issueId, title: 'Already imported', url: 'https://linear.app/acme/issue/PRD-1', team: { id: team }, archivedAt: null, description: original.body }], pageInfo: { hasNextPage: false } } } });
      if (id === 'github-slack-digest' && url.pathname.endsWith('/conversations.history')) return json({ ok: true, has_more: false, messages: [{ type: 'message', user: 'U123', ts, text: original.body }] });
      if (url.pathname.endsWith('/drafts')) return json({ drafts: [{ id: 'r123', message: { id: '18cd123' } }], resultSizeEstimate: 1 });
      if (url.pathname.endsWith('/drafts/r123')) return json({ id: 'r123', message: { id: '18cd123', raw: mime(original.body, 'base64') } });
    });
    const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    expect(item.action).toBe('skip'); expect(item.existing?.id).toBeTruthy(); expect(item.marker).toBe(original.marker);
  });

  it.each(['calendar-notion-prep', 'gmail-notion-inbox'] as const)('%s re-reads an active direct child and exact first-paragraph marker; canonical links only', async (id) => {
    const [item] = await (providerMock(), previewAutomation(id, selections[id], tokens, () => {}));
    const fetch = providerMock((url, _, body) => {
      if (url.pathname === '/v1/search' && body.query) return json({ results: [page(childId, parent, { url: 'javascript:alert(1)' })], has_more: false });
      if (url.pathname === `/v1/pages/${childId}`) return json(page(childId, parent));
      if (url.pathname === `/v1/blocks/${childId}/children`) return json({ results: [paragraph(item.marker)], has_more: true });
    });
    const match = await findAutomationMatch(id, selections[id], item, tokens, () => {});
    expect(match).toEqual({ id: childId, title: 'Brew desk', url: `https://www.notion.so/${childId.replaceAll('-', '')}` });
    expect(await createAutomationItem(id, selections[id], item, tokens, () => {})).toEqual(match);
    expect(posts(fetch).some((request) => request.url.endsWith('/v1/pages'))).toBe(false);
  });

  it.each([
    { archived: true }, { in_trash: true }, { parent: { type: 'page_id', page_id: otherParent } },
  ])('ignores a Notion search candidate whose re-read is stale: %j', async (change) => {
    providerMock(); const id = 'gmail-notion-inbox'; const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    providerMock((url, _, body) => {
      if (url.pathname === '/v1/search' && body.query) return json({ results: [page(childId, parent)], has_more: false });
      if (url.pathname === `/v1/pages/${childId}`) return json(page(childId, parent, change));
      if (url.pathname.includes('/v1/blocks/')) throw new Error('Stale page must not reach block read');
    });
    expect(await findAutomationMatch(id, selections[id], item, tokens, () => {})).toBeUndefined();
  });

  it.each(['suffix', 'archived', 'in_trash'])('rejects Notion lookalike/inactive markers: %s', async (kind) => {
    providerMock(); const id = 'gmail-notion-inbox'; const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    providerMock((url, _, body) => {
      if (url.pathname === '/v1/search' && body.query) return json({ results: [page(childId, parent)], has_more: false });
      if (url.pathname === '/v1/blocks/' + childId + '/children') return json({ results: [paragraph(kind === 'suffix' ? `${item.marker}-extra` : item.marker, kind === 'suffix' ? {} : { [kind]: true })], has_more: false });
    });
    expect(await findAutomationMatch(id, selections[id], item, tokens, () => {})).toBeUndefined();
  });

  it.each(['slack-linear-intake', 'gmail-linear-tasks'] as const)('%s Linear match requires the authorized team and an exact description marker line', async (id) => {
    providerMock(); const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    const issue = (description: string, teamId = team) => ({ id: issueId, title: 'Imported message', url: 'https://linear.app/acme/issue/PRD-1', description, team: { id: teamId }, archivedAt: null });
    const fetch = providerMock((url, _, body) => {
      if (url.hostname === 'api.linear.app' && body.query.includes('AutomationMatches')) {
        expect(body.variables).toEqual({ team, marker: item.marker });
        return json({ data: { issues: { nodes: [issue(item.marker, otherParent), issue(`${item.marker}-extra`), issue(`${item.marker}\n\nOriginal message`)], pageInfo: { hasNextPage: false } } } });
      }
    });
    expect(await createAutomationItem(id, selections[id], item, tokens, () => {})).toMatchObject({ id: issueId });
    expect(posts(fetch).some((request) => request.body.query?.includes('AutomationCreate'))).toBe(false);
  });

  it('Slack digest dedup matches only exact marker lines posted by the connected user in selected channel', async () => {
    providerMock(); const id = 'github-slack-digest'; const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    const fetch = providerMock((url) => {
      if (url.pathname.endsWith('/conversations.history')) {
        expect(url.searchParams.get('channel')).toBe('C456'); expect(url.searchParams.get('limit')).toBe('100');
        return json({ ok: true, has_more: true, messages: [{ type: 'message', ts, user: 'U234', text: item.marker }, { type: 'message', ts, user: 'U123', text: `${item.marker}-extra` }, { type: 'message', ts, user: 'U123', text: `${item.marker}\n\nDigest` }] });
      }
    });
    expect(await createAutomationItem(id, selections[id], item, tokens, () => {})).toMatchObject({ id: ts });
    expect(posts(fetch).some((request) => request.url.endsWith('chat.postMessage'))).toBe(false);
  });

  it.each(['8bit', 'base64', 'quoted-printable'])('Gmail draft dedup decodes %s and matches exact markers, not lookalikes', async (encoding) => {
    providerMock(); const id = 'hubspot-gmail-followup'; const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    providerMock((url) => {
      if (url.pathname.endsWith('/drafts')) return json({ drafts: [{ id: 'r122', message: { id: '18cd122' } }, { id: 'r123', message: { id: '18cd123' } }], resultSizeEstimate: 2 });
      if (url.pathname.endsWith('/drafts/r122')) return json({ id: 'r122', message: { id: '18cd122', raw: mime(`${item.marker}-extra`, encoding) } });
      if (url.pathname.endsWith('/drafts/r123')) return json({ id: 'r123', message: { id: '18cd123', raw: mime(`${item.marker}\r\n\r\nDraft`, encoding) } });
    });
    expect(await findAutomationMatch(id, selections[id], item, tokens, () => {})).toMatchObject({ id: 'r123', url: 'https://mail.google.com/mail/u/0/#drafts/18cd123' });
  });

  it('decodes realistic multipart Gmail drafts with folded headers and ignores attachments as marker evidence', async () => {
    providerMock(); const id = 'hubspot-gmail-followup'; const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    const multipart = (marker: string) => Buffer.from(`MIME-Version: 1.0\r\nContent-Type: multipart/mixed;\r\n boundary="outer"\r\n\r\n--outer\r\nContent-Type: multipart/alternative; boundary=inner\r\n\r\n--inner\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(marker).toString('base64')}\r\n--inner\r\nContent-Type: text/html\r\n\r\n<p>Draft</p>\r\n--inner--\r\n--outer\r\nContent-Type: text/plain\r\nContent-Disposition: attachment; filename=notes.txt\r\n\r\n${item.marker}\r\n--outer--\r\n`).toString('base64url');
    providerMock((url) => {
      if (url.pathname.endsWith('/drafts')) return json({ drafts: [{ id: 'r122', message: { id: '18cd122' } }, { id: 'r123', message: { id: '18cd123' } }], resultSizeEstimate: 2 });
      if (url.pathname.endsWith('/drafts/r122')) return json({ id: 'r122', message: { id: '18cd122', raw: multipart(`${item.marker}-extra`) } });
      if (url.pathname.endsWith('/drafts/r123')) return json({ id: 'r123', message: { id: '18cd123', raw: multipart(item.marker) } });
    });
    expect(await findAutomationMatch(id, selections[id], item, tokens, () => {})).toMatchObject({ id: 'r123' });
  });

  it('never replaces a previously reviewed Skip if its match disappears', async () => {
    providerMock(); const id = 'gmail-notion-inbox'; const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    const fetch = providerMock();
    await expect(createAutomationItem(id, selections[id], { ...item, action: 'skip', existing: { id: childId, title: 'Old import' } }, tokens, () => {})).rejects.toThrow('previously matched');
    expect(posts(fetch).some((request) => request.url.endsWith('/v1/pages'))).toBe(false);
  });
});

describe('fail-closed validation, authorization, and provider errors', () => {
  it('pages past Slack bots/system messages and caps the source at ten verified human messages', async () => {
    const fetch = providerMock((url) => {
      if (url.pathname.endsWith('/conversations.history')) {
        if (!url.searchParams.get('cursor')) return json({ ok: true, has_more: true, response_metadata: { next_cursor: 'page2' }, messages: Array.from({ length: 10 }, (_, n) => ({ type: 'message', bot_id: 'B123', user: 'U234', ts: `17965188${String(n).padStart(2, '0')}.000000`, text: 'bot' })) });
        expect(url.searchParams.get('cursor')).toBe('page2');
        return json({ ok: true, has_more: true, response_metadata: { next_cursor: 'page3' }, messages: Array.from({ length: 10 }, (_, n) => ({ type: 'message', user: 'U234', ts: `17965187${String(n).padStart(2, '0')}.000000`, text: `Human report ${n}` })) });
      }
    });
    expect(await previewAutomation('slack-linear-intake', selections['slack-linear-intake'], tokens, () => {})).toHaveLength(10);
    expect(fetch.mock.calls.filter(([url]) => String(url).includes('conversations.history'))).toHaveLength(2);
  });

  it('does not mistake a Slack bot author with a user-shaped ID for a human', async () => {
    providerMock((url) => url.pathname.endsWith('/users.info') ? json({ ok: true, user: { id: 'U234', is_bot: true } }) : undefined);
    expect(await previewAutomation('slack-linear-intake', selections['slack-linear-intake'], tokens, () => {})).toEqual([]);
  });

  it.each(ids)('%s never reports success on an unconfirmed/malformed write response', async (id) => {
    providerMock(); const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    providerMock((url, init, body) => {
      if (init.method === 'POST' && (url.pathname === '/v1/pages' || url.pathname.endsWith('/drafts') || url.pathname.endsWith('chat.postMessage') || body.query?.includes('AutomationCreate'))) return json({ ok: true, private: 'SECRET' });
    });
    await expect(createAutomationItem(id, selections[id], item, tokens, () => {})).rejects.toThrow(/could not be verified safely|Linear access was not confirmed/);
  });

  it('refuses a Gmail write response with SENT or without a DRAFT label', async () => {
    providerMock(); const id = 'hubspot-gmail-followup'; const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    providerMock((url, init) => url.pathname.endsWith('/drafts') && init.method === 'POST' ? json({ id: 'r123', message: { id: '18cd123', labelIds: ['SENT'] } }) : undefined);
    await expect(createAutomationItem(id, selections[id], item, tokens, () => {})).rejects.toThrow('draft-only');
  });

  it('re-reads Gmail draft metadata when the create response only supplies IDs', async () => {
    providerMock(); const id = 'hubspot-gmail-followup'; const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    const fetch = providerMock((url, init) => {
      if (url.pathname.endsWith('/drafts') && init.method === 'POST') return json({ id: 'r123', message: { id: '18cd123', threadId: '18cd123' } });
      if (url.pathname.endsWith('/drafts/r123')) {
        expect(url.searchParams.get('format')).toBe('metadata');
        return json({ id: 'r123', message: { id: '18cd123', labelIds: ['DRAFT'] } });
      }
    });
    expect(await createAutomationItem(id, selections[id], item, tokens, () => {})).toMatchObject({ id: 'r123' });
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/drafts/r123?format=metadata'))).toBe(true);
  });

  it('fails closed on network errors and malformed JSON without leaking exception details', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('SECRET network data'); }));
    await expect(listAutomationResources('github-slack-digest', 'source', tokens)).rejects.not.toThrow('SECRET');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('SECRET invalid JSON', { status: 200 })));
    await expect(listAutomationResources('github-slack-digest', 'source', tokens)).rejects.not.toThrow('SECRET');
  });

  it('requires an unambiguous actual associated HubSpot email', async () => {
    providerMock((url) => {
      if (url.pathname.endsWith('/associations/contacts')) return json({ results: [{ toObjectId: 234 }, { toObjectId: 235 }] });
      if (url.pathname.endsWith('/contacts/235')) return json({ id: '235', properties: { email: 'other@example.com' } });
    });
    await expect(previewAutomation('hubspot-gmail-followup', selections['hubspot-gmail-followup'], tokens, () => {})).rejects.toThrow('multiple contact');
  });

  it.each([
    { pipeline: 'elsewhere', hs_next_activity_date: '2026-12-06T12:00:00Z' },
    { pipeline: 'default', hs_next_activity_date: '2026-12-07T00:00:00Z' },
  ])('does not propose due deals outside the selected pipeline/day: %j', async (properties) => {
    providerMock((url) => url.pathname.endsWith('/deals/search') ? json({ results: [deal({ properties: { ...deal().properties, ...properties } })], total: 1 }) : undefined);
    expect(await previewAutomation('hubspot-gmail-followup', selections['hubspot-gmail-followup'], tokens, () => {})).toEqual([]);
  });

  it('rejects unreadable or HTML-only Gmail draft evidence rather than guessing no match', async () => {
    providerMock(); const id = 'hubspot-gmail-followup'; const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    providerMock((url) => {
      if (url.pathname.endsWith('/drafts')) return json({ drafts: [{ id: 'r123', message: { id: '18cd123' } }], resultSizeEstimate: 1 });
      if (url.pathname.endsWith('/drafts/r123')) return json({ id: 'r123', message: { id: '18cd123', raw: Buffer.from('Content-Type: text/html\r\n\r\n<p>No marker</p>').toString('base64url') } });
    });
    await expect(findAutomationMatch(id, selections[id], item, tokens, () => {})).rejects.toThrow('plain-text');
  });

  it.each(ids)('%s refuses a destination absent from the user-authorized choices, with no write', async (id) => {
    const fetch = providerMock();
    await expect(previewAutomation(id, { ...selections[id], destinationId: id.includes('notion') ? otherParent : 'forbidden' }, tokens, () => {})).rejects.toThrow(/access was not confirmed/);
    expect(posts(fetch).some((request) => request.url.endsWith('/v1/pages') || request.url.endsWith('/drafts') || request.url.endsWith('chat.postMessage') || request.body.query?.includes('AutomationCreate'))).toBe(false);
  });

  it.each(ids)('%s refuses arbitrary source IDs before source requests', async (id) => {
    providerMock();
    await expect(previewAutomation(id, { ...selections[id], sourceId: 'https://evil.example/exfiltrate' }, tokens, () => {})).rejects.toThrow(/access was not confirmed/);
  });

  it.each([401, 403, 404, 429, 500])('HTTP %s never leaks raw provider body', async (status) => {
    providerMock(() => json({ message: 'SECRET provider details', access_token: 'secret' }, status));
    await expect(listAutomationResources('github-slack-digest', 'source', tokens)).rejects.toThrow(/GitHub|github/);
    await expect(listAutomationResources('github-slack-digest', 'source', tokens)).rejects.not.toThrow(/SECRET|secret/);
  });

  it.each([{}, { ok: false, error: 'SECRET unknown_error' }, { ok: true, user_id: 'U123', team_id: 'T123', bot_id: 'B123' }])('rejects malformed/error/bot Slack authentication safely: %j', async (response) => {
    providerMock((url) => url.pathname.endsWith('/auth.test') ? json(response) : undefined);
    await expect(listAutomationResources('slack-linear-intake', 'source', tokens)).rejects.not.toThrow('SECRET');
  });

  it('refuses bot tokens and missing tokens without network requests', async () => {
    const fetch = providerMock();
    await expect(listAutomationResources('slack-linear-intake', 'source', { slack: 'xoxb-bot' })).rejects.toThrow('Slack');
    await expect(listAutomationResources('github-slack-digest', 'source', {})).rejects.toThrow('GitHub');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([{ is_read_only: true }, { is_frozen: true }, { is_thread_only: true }, { is_member: false }, { is_archived: true }, { properties: { posting_restricted_to: { type: ['admin'] } } }])('excludes unwritable Slack destinations: %j', async (change) => {
    providerMock((url) => url.pathname.endsWith('/conversations.info') ? json({ ok: true, channel: channel(url.searchParams.get('channel')!, change) }) : undefined);
    expect(await listAutomationResources('github-slack-digest', 'destination', tokens)).toEqual([]);
  });

  it('rejects partial GraphQL errors even alongside data and never exposes the payload', async () => {
    providerMock((url) => url.hostname === 'api.linear.app' ? json({ data: { teams: { nodes: [] } }, errors: [{ message: 'SECRET schema detail' }] }) : undefined);
    await expect(listAutomationResources('slack-linear-intake', 'destination', tokens)).rejects.toThrow('Linear access');
    await expect(listAutomationResources('slack-linear-intake', 'destination', tokens)).rejects.not.toThrow('SECRET');
  });

  it.each(ids)('%s rejects malformed successful provider payloads', async (id) => {
    providerMock((url, _, body) => {
      if (url.pathname.endsWith('/conversations.history') && id === 'slack-linear-intake') return json({ ok: true, has_more: false, messages: [{ type: 'message', ts: 'BAD', text: 'PRIVATE' }] });
      if (url.pathname === '/search/issues' && id === 'github-slack-digest') return json({ items: [{ number: 'BAD' }], total_count: 1, incomplete_results: false });
      if (url.pathname.endsWith('/events') && id === 'calendar-notion-prep') return json({ items: [{ id: 'event', status: 'confirmed' }] });
      if (url.pathname.endsWith('/messages/18cabc123') && ['gmail-notion-inbox', 'gmail-linear-tasks'].includes(id)) return json({ id: '18cabc123', snippet: 'PRIVATE' });
      if (url.pathname.endsWith('/deals/search') && id === 'hubspot-gmail-followup') return json({ results: [{ id: '123', properties: {} }], total: 1 });
    });
    await expect(previewAutomation(id, selections[id], tokens, () => {})).rejects.not.toThrow('PRIVATE');
  });

  it.each(['github', 'slack', 'notion', 'calendar', 'linear'] as const)('rejects incomplete %s resource pagination', async (provider) => {
    providerMock((url, _, body) => {
      if (provider === 'github' && url.pathname === '/user/repos') return json([], 200, { Link: '<https://evil.example/>; rel="next"' });
      if (provider === 'slack' && url.pathname.endsWith('/conversations.list')) return json({ ok: true, channels: [], response_metadata: { next_cursor: 'more' } });
      if (provider === 'notion' && url.pathname === '/v1/search') return json({ results: [], has_more: true, next_cursor: null });
      if (provider === 'calendar' && url.pathname.endsWith('/calendarList')) return json({ items: [], nextPageToken: 'more' });
      if (provider === 'linear' && body?.query?.includes('AutomationTeams')) return json({ data: { teams: { nodes: [], pageInfo: { hasNextPage: true } } } });
    });
    const id = provider === 'github' ? 'github-slack-digest' : provider === 'slack' || provider === 'linear' ? 'slack-linear-intake' : 'calendar-notion-prep';
    await expect(listAutomationResources(id, provider === 'notion' || provider === 'linear' ? 'destination' : 'source', tokens)).rejects.toThrow('100-record');
  });

  it.each(ids)('%s refuses incomplete duplicate scans rather than silently creating', async (id) => {
    providerMock(); const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    const fetch = providerMock((url, _, body) => {
      if (url.pathname === '/v1/search' && body.query) return json({ results: [], has_more: true });
      if (url.hostname === 'api.linear.app' && body.query.includes('AutomationMatches')) return json({ data: { issues: { nodes: [], pageInfo: { hasNextPage: true } } } });
      if (url.pathname.endsWith('/conversations.history')) return json({ ok: true, messages: [], has_more: true });
      if (url.pathname.endsWith('/drafts')) return json({ drafts: [], resultSizeEstimate: 150, nextPageToken: 'more' });
    });
    await expect(createAutomationItem(id, selections[id], item, tokens, () => {})).rejects.toThrow('100-record');
    expect(posts(fetch).some((request) => request.url.endsWith('/v1/pages') || request.url.endsWith('/drafts') || request.url.endsWith('chat.postMessage') || request.body.query?.includes('AutomationCreate'))).toBe(false);
  });

  it('fails closed when a Notion candidate cannot be re-read or its first100 blocks are incomplete', async () => {
    providerMock(); const id = 'gmail-notion-inbox'; const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    providerMock((url, _, body) => {
      if (url.pathname === '/v1/search' && body.query) return json({ results: [page(childId, parent)], has_more: false });
      if (url.pathname === `/v1/pages/${childId}`) return json({ private: 'SECRET' }, 403);
    });
    await expect(findAutomationMatch(id, selections[id], item, tokens, () => {})).rejects.toThrow('Notion access');
    providerMock((url, _, body) => {
      if (url.pathname === '/v1/search' && body.query) return json({ results: [page(childId, parent)], has_more: false });
      if (url.pathname === `/v1/blocks/${childId}/children`) return json({ results: [], has_more: true });
    });
    await expect(findAutomationMatch(id, selections[id], item, tokens, () => {})).rejects.toThrow('100-record');
  });

  it.each([null, '', 'not an email', 'victim@example.com\r\nBcc: hidden@example.com'])('never invents an email or injects MIME headers when contact email is %j', async (email) => {
    const fetch = providerMock((url) => url.pathname.endsWith('/contacts/234') ? json({ id: '234', properties: { email } }) : undefined);
    expect(await previewAutomation('hubspot-gmail-followup', selections['hubspot-gmail-followup'], tokens, () => {})).toEqual([]);
    expect(posts(fetch).some((request) => request.url.endsWith('/drafts'))).toBe(false);
  });

  it('requires a new preview if the actual deal recipient changes between approval and draft creation', async () => {
    providerMock(); const id = 'hubspot-gmail-followup'; const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    const fetch = providerMock((url) => url.pathname.endsWith('/contacts/234') ? json({ id: '234', properties: { email: 'new@example.com' } }) : undefined);
    await expect(createAutomationItem(id, selections[id], item, tokens, () => {})).rejects.toThrow('recipient changed');
    expect(posts(fetch).some((request) => request.url.endsWith('/drafts'))).toBe(false);
  });

  it.each(ids)('%s rejects marker tampering and unsafe source links', async (id) => {
    providerMock(); const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    await expect(createAutomationItem(id, selections[id], { ...item, marker: item.marker + '-extra' }, tokens, () => {})).rejects.toThrow('marker changed');
    await expect(createAutomationItem(id, selections[id], { ...item, sourceUrl: 'https://evil.example/private' }, tokens, () => {})).rejects.toThrow('could not be verified safely');
  });

  it('rejects impossible dates and expired sessions without a request', async () => {
    const fetch = providerMock();
    await expect(previewAutomation('calendar-notion-prep', { ...selections['calendar-notion-prep'], date: '2026-02-30' }, tokens, () => {})).rejects.toThrow();
    await expect(previewAutomation('gmail-notion-inbox', selections['gmail-notion-inbox'], tokens, () => { throw new Error('expired'); })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rechecks session activity after async provider reads and before any write', async () => {
    providerMock(); const id = 'gmail-notion-inbox'; const [item] = await previewAutomation(id, selections[id], tokens, () => {});
    let active = true;
    const fetch = providerMock((url, _, body) => {
      if (url.pathname === '/v1/search' && body.query) { active = false; return json({ results: [], has_more: false }); }
    });
    await expect(createAutomationItem(id, selections[id], item, tokens, () => { if (!active) throw new Error('expired'); })).rejects.toThrow();
    expect(posts(fetch).some((request) => request.url.endsWith('/v1/pages'))).toBe(false);
  });
});