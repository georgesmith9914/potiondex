import { afterEach, describe, expect, it, vi } from 'vitest';
import { AutomationAdapterError, createAutomationItem, findAutomationMatch, listAutomationResources, previewAutomation, verifyAutomationResources } from '../src/utils/automation-adapters';
import type { AutomationId, AutomationItem } from '../src/utils/automation-adapters';
import { automationLink } from '../src/utils/automation-links';
import { createTask } from '../src/utils/automation-task-adapters';
import { automationRoute } from '../src/utils/automation-runtime';
import { getPrivateOAuthScopes } from '../src/utils/private-oauth-errors';
import { clearPrivateSession, getOrCreatePrivateSession, setProviderToken } from '../src/utils/private-session';

const origin = 'https://potiondex.test';
const providers = ['asana', 'monday'] as const;
type Provider = typeof providers[number];
const potion = (provider: Provider): AutomationId => provider === 'asana' ? 'gmail-asana-tasks' : 'gmail-monday-items';
const destination = (provider: Provider) => provider === 'asana' ? '10:20:30' : '10:20:30:topics:notes';
const selection = (provider: Provider) => ({ sourceId: 'STARRED', destinationId: destination(provider), date: '2026-12-13' });
const project = () => ({ gid: '30', name: 'Project', archived: false, workspace: { gid: '10' }, team: { gid: '20' } });
const board = () => ({ id: '30', name: 'Board', state: 'active', access_level: 'edit', workspace_id: '20', url: 'https://alice.monday.com/boards/30', groups: [{ id: 'topics', title: 'Inbox', archived: false, deleted: false }], columns: [{ id: 'notes', title: 'Notes', type: 'long_text', archived: false }] });
function item(provider: Provider): AutomationItem {
  const marker = `PotionDex ${potion(provider)}: abc123`;
  return { id: 'abc123', title: `Literal <subject>${provider === 'monday' ? ' [Gmail abc123]' : ''}`, body: `${marker}\n\nApproved bytes: "quotes" \\ slash\nUnicode ☕`, sourceUrl: 'https://mail.google.com/mail/u/0/#all/abc123', marker, action: 'create' };
}
const asanaTask = (value: AutomationItem) => ({ gid: '40', name: value.title, notes: value.body, workspace: { gid: '10' }, projects: [{ gid: '30' }] });
const mondayItem = (value: AutomationItem) => ({ id: '40', name: value.title, state: 'active', url: 'https://alice.monday.com/boards/30/pulses/40', board: { id: '30' }, group: { id: 'topics' }, column_values: [{ id: 'notes', type: 'long_text', text: value.body }] });
type Call = { url: URL; init: RequestInit; query: string; variables: Record<string, any> };
function mockProvider(provider: Provider, change?: (call: Call, value: any) => any) {
  const writes: Call[] = [];
  const calls: Call[] = [];
  let existing = false;
  const fetcher = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const payload = typeof init.body === 'string' ? JSON.parse(init.body) : {};
    const call: Call = { url, init, query: payload.query ?? '', variables: payload.variables ?? {} }; calls.push(call);
    expect(init.redirect).toBe('error');
    expect(init.cache).toBe('no-store');
    const google = url.origin === 'https://gmail.googleapis.com';
    expect(url.origin).toBe(google ? 'https://gmail.googleapis.com' : provider === 'asana' ? 'https://app.asana.com' : 'https://api.monday.com');
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer alice-${google ? 'gmail' : provider}`);
    let value: any;
    if (google) {
      expect(init.method ?? 'GET').toBe('GET');
      if (url.pathname.endsWith('/profile')) value = { emailAddress: 'alice@example.test' };
      else if (url.pathname.endsWith('/labels')) value = { labels: [{ id: 'STARRED', name: 'Starred', type: 'system' }, { id: 'INBOX', name: 'Inbox', type: 'system' }, { id: 'Label_1', name: 'Chosen', type: 'user' }] };
      else if (url.pathname.endsWith('/messages')) value = { messages: [{ id: 'abc123' }], resultSizeEstimate: 1 };
      else if (url.pathname.endsWith('/messages/abc123')) value = { id: 'abc123', labelIds: ['STARRED'], snippet: 'Provided snippet', internalDate: '1780000000000', payload: { headers: [{ name: 'Subject', value: 'Literal <subject>' }, { name: 'From', value: 'Sender <sender@example.test>' }] } };
      else throw new Error('Unexpected Gmail endpoint');
    } else if (provider === 'asana') {
      expect(url.pathname.startsWith('/api/1.0/')).toBe(true);
      if (init.method === 'POST') { expect(url.pathname).toBe('/api/1.0/tasks'); writes.push(call); value = { data: { ...asanaTask(item(provider)), name: payload.data.name, notes: payload.data.notes } }; }
      else if (url.pathname.endsWith('/workspaces')) value = { data: [{ gid: '10', name: 'Workspace' }], next_page: null };
      else if (url.pathname.endsWith('/projects')) value = { data: [project()], next_page: null };
      else if (url.pathname.endsWith('/projects/30')) value = { data: project() };
      else if (url.pathname.endsWith('/projects/30/tasks')) value = { data: existing ? [{ gid: '40' }] : [], next_page: null };
      else if (url.pathname.endsWith('/tasks/40')) value = { data: asanaTask(item(provider)) };
      else throw new Error('Unexpected Asana endpoint');
    } else {
      expect(url.href).toBe('https://api.monday.com/v2');
      expect(new Headers(init.headers).get('API-Version')).toBe('2026-10');
      if (call.query.includes('mutation')) { writes.push(call); value = { data: { create_item: { ...mondayItem(item(provider)), name: call.variables.name, column_values: [{ id: 'notes', type: 'long_text', text: JSON.parse(call.variables.columns).notes.text }] } } }; }
      else if (call.query.includes('PotionAccount')) value = { data: { account: { id: '10', slug: 'alice' } } };
      else if (call.query.includes('PotionMoreBoards')) value = { data: { boards: [] } };
      else if (call.query.includes('PotionItems')) value = { data: { boards: [{ id: '30', items_page: { cursor: null, items: existing ? [mondayItem(item(provider))] : [] } }] } };
      else value = { data: { boards: [board()] } };
    }
    const output = change ? change(call, value) : value;
    return output instanceof Response ? output : new Response(JSON.stringify(output), { headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetcher);
  return { writes, calls, fetcher, duplicate: () => { existing = true; } };
}
const tokens = (provider: Provider) => ({ gmail: 'alice-gmail', [provider]: `alice-${provider}` });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe.each(providers)('%s real adapter with mocked fixed-origin provider', (provider) => {
  it('uses the same error class through the direct task-adapter circular import', async () => {
    await expect(createTask(provider, destination(provider), { ...item(provider), body: 'invalid marker' }, tokens(provider), () => {})).rejects.toBeInstanceOf(AutomationAdapterError);
  });
  it('lists only discovered source and destination choices and previews read-only literal metadata', async () => {
    const mock = mockProvider(provider);
    expect((await listAutomationResources(potion(provider), 'source', tokens(provider))).map((r) => r.id)).toEqual(['STARRED', 'Label_1']);
    expect(await listAutomationResources(potion(provider), 'destination', tokens(provider))).toEqual([{ id: destination(provider), title: expect.any(String), url: provider === 'asana' ? 'https://app.asana.com/0/30/list' : 'https://alice.monday.com/boards/30' }]);
    const first = await previewAutomation(potion(provider), selection(provider), tokens(provider), () => {});
    const later = await previewAutomation(potion(provider), { ...selection(provider), date: '2027-01-15' }, tokens(provider), () => {});
    expect(first).toEqual(later); expect(first[0].marker).toBe(item(provider).marker);
    expect(first[0].title).toBe(item(provider).title); expect(first[0].body).toContain('Sender <sender@example.test>');
    expect(first[0].body).toContain(provider === 'asana' ? 'Task title:' : 'Item name:');
    expect(mock.writes).toHaveLength(0);
    expect(mock.calls.every((call) => !/send|modify|batchModify|tasks\/search/.test(call.url.href))).toBe(true);
  });
  it('writes only reviewed atomic content, with no secondary updates or guessed fields', async () => {
    const mock = mockProvider(provider); const reviewed = item(provider);
    const result = await createAutomationItem(potion(provider), selection(provider), reviewed, tokens(provider), () => {});
    expect(result.id).toBe('40'); expect(mock.writes).toHaveLength(1);
    const write = mock.writes[0];
    if (provider === 'asana') expect(JSON.parse(write.init.body as string)).toEqual({ data: { workspace: '10', projects: ['30'], name: reviewed.title, notes: reviewed.body } });
    else {
      expect(write.variables).toEqual({ board: '30', group: 'topics', name: reviewed.title, columns: JSON.stringify({ notes: { text: reviewed.body } }) });
      expect(write.query).toContain('create_labels_if_missing: false'); expect(write.query).not.toContain('create_update');
    }
  });
  it('rechecks late duplicates and reports onDuplicate without a write', async () => {
    const mock = mockProvider(provider); mock.duplicate(); const onDuplicate = vi.fn();
    expect((await createAutomationItem(potion(provider), selection(provider), item(provider), tokens(provider), () => {}, { onDuplicate })).id).toBe('40');
    expect(onDuplicate).toHaveBeenCalledOnce(); expect(mock.writes).toHaveLength(0);
  });
  it('never replaces a lost reviewed Skip', async () => {
    const mock = mockProvider(provider);
    await expect(createAutomationItem(potion(provider), selection(provider), { ...item(provider), action: 'skip' }, tokens(provider), () => {})).rejects.toThrow('previously matched');
    expect(mock.writes).toHaveLength(0);
  });
  it.each(['source', 'destination'])('rejects foreign %s choices before reading source content or writing', async (kind) => {
    const mock = mockProvider(provider);
    await expect(previewAutomation(potion(provider), { ...selection(provider), [kind === 'source' ? 'sourceId' : 'destinationId']: 'foreign' }, tokens(provider), () => {})).rejects.toBeInstanceOf(AutomationAdapterError);
    expect(mock.calls.some((c) => /\/messages/.test(c.url.pathname))).toBe(false); expect(mock.writes).toHaveLength(0);
  });
  it('rejects mismatched Gmail metadata identity/label', async () => {
    const mock = mockProvider(provider, (call, value) => call.url.pathname.endsWith('/messages/abc123') ? { ...value, id: 'def456', labelIds: [] } : value);
    await expect(previewAutomation(potion(provider), selection(provider), tokens(provider), () => {})).rejects.toThrow(); expect(mock.writes).toHaveLength(0);
  });
  it.each([401, 403, 404, 429, 500])('redacts provider errors and never retries HTTP %s', async (status) => {
    const mock = mockProvider(provider, () => new Response('private-token raw-provider-error', { status }));
    const error = await listAutomationResources(potion(provider), 'destination', tokens(provider)).catch((error: Error) => error);
    expect(error).toBeInstanceOf(AutomationAdapterError); expect(String(error)).not.toMatch(/private-token|raw-provider/); expect(mock.fetcher).toHaveBeenCalledTimes(1);
  });
  it('rejects a connection expiring between the last verification await and mutation', async () => {
    let expired = false;
    const mock = mockProvider(provider, (call, value) => {
      if ((provider === 'asana' && call.url.pathname.endsWith('/projects/30')) || (provider === 'monday' && call.query.includes('PotionBoard('))) expired = true;
      return value;
    });
    await expect(createAutomationItem(potion(provider), selection(provider), item(provider), tokens(provider), () => { if (expired) throw new Error('expired'); })).rejects.toThrow(); expect(mock.writes).toHaveLength(0);
  });
  it('keeps the existing runtime scope, expiry and cross-user approval guard chain', async () => {
    const mock = mockProvider(provider);
    const req = (sid?: string, body?: unknown, action = 'status') => new Request(`${origin}/api/private/automation/${potion(provider)}/${action}`, { method: body === undefined ? 'GET' : 'POST', headers: { origin, ...(sid ? { cookie: `pd_private_session=${sid}` } : {}), 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const alice = getOrCreatePrivateSession(req()); const bob = getOrCreatePrivateSession(req());
    try {
      for (const session of [alice, bob]) for (const ingredient of ['gmail', provider] as const) setProviderToken(session.id, ingredient, `alice-${ingredient}`, Date.now(), { scopes: getPrivateOAuthScopes(ingredient, `/private/brew/${potion(provider)}`), expiresAt: Date.now() + 60_000 });
      alice.automationPlan = { id: crypto.randomUUID(), potionId: potion(provider), expiresAt: Date.now() + 60_000, selection: selection(provider), source: { id: 'STARRED', title: 'Starred' }, destination: { id: destination(provider), title: 'Chosen' }, items: [item(provider)] };
      expect((await automationRoute(req(bob.id, { previewId: alice.automationPlan.id }, 'run'), potion(provider), 'run')).status).toBe(409);
      for (const scopes of [undefined, []]) {
        alice.providerScopes![provider] = scopes;
        expect((await automationRoute(req(alice.id, selection(provider), 'preview'), potion(provider), 'preview')).status).toBe(401);
      }
      alice.providerScopes![provider] = getPrivateOAuthScopes(provider, `/private/brew/${potion(provider)}`);
      alice.providerExpiresAt![provider] = Date.now() - 1;
      expect((await automationRoute(req(alice.id, selection(provider), 'preview'), potion(provider), 'preview')).status).toBe(401);
      expect(mock.calls).toHaveLength(0);
    } finally { clearPrivateSession(req(alice.id)); clearPrivateSession(req(bob.id)); }
  });
});

describe('Asana bounded project membership and exact notes', () => {
  it('accepts a team-less workspace project and provider names beyond our display bound', async () => {
    mockProvider('asana', (call, value) => call.url.pathname.endsWith('/projects') ? { ...value, data: [{ ...project(), name: 'P'.repeat(600), team: null }] } : value);
    expect(await listAutomationResources('gmail-asana-tasks', 'destination', tokens('asana'))).toEqual([{ id: '10:0:30', title: expect.stringMatching(/^Workspace \/ P+$/), url: 'https://app.asana.com/0/30/list' }]);
  });
  it.each(['', 'T'.repeat(600)])('bounds duplicate display names without rejecting real task name length', async (name) => {
    const mock = mockProvider('asana', (call, value) => call.url.pathname.endsWith('/tasks/40') ? { data: { ...value.data, name } } : value); mock.duplicate();
    const match = await findAutomationMatch('gmail-asana-tasks', selection('asana'), item('asana'), tokens('asana'), () => {});
    expect(match?.title).toBe(name ? name.slice(0, 500) : 'Asana task 40');
  });
  it.each(['archived', 'workspace', 'team', 'gid'])('rejects changed project %s', async (field) => {
    mockProvider('asana', (call, value) => call.url.pathname.endsWith('/projects/30') ? { data: { ...project(), [field]: field === 'archived' ? true : field === 'gid' ? '99' : { gid: '99' } } } : value);
    await expect(verifyAutomationResources('gmail-asana-tasks', selection('asana'), tokens('asana'), () => {})).rejects.toThrow();
  });
  it.each(['workspaces', 'projects', 'tasks'])('stops incomplete %s pagination without following next_page.uri', async (kind) => {
    const mock = mockProvider('asana', (call, value) => call.url.pathname.endsWith(`/${kind}`) ? { ...value, next_page: { offset: 'next', uri: 'http://127.0.0.1/steal' } } : value);
    await expect(findAutomationMatch('gmail-asana-tasks', selection('asana'), item('asana'), tokens('asana'), () => {})).rejects.toThrow('100-record'); expect(mock.writes).toHaveLength(0);
  });
  it('rejects more than 100 tasks and never uses premium workspace search', async () => {
    const mock = mockProvider('asana', (call, value) => call.url.pathname.endsWith('/tasks') ? { data: Array.from({ length: 101 }, (_, n) => ({ gid: String(n + 1) })), next_page: null } : value);
    await expect(findAutomationMatch('gmail-asana-tasks', selection('asana'), item('asana'), tokens('asana'), () => {})).rejects.toThrow(); expect(mock.calls.every((c) => !c.url.pathname.includes('search'))).toBe(true);
  });
  it.each(['gid', 'workspace', 'projects', 'notes'])('rejects inaccessible/moved task %s after listing', async (field) => {
    const mock = mockProvider('asana', (call, value) => call.url.pathname.endsWith('/tasks/40') ? { data: { ...value.data, [field]: field === 'gid' ? '99' : field === 'workspace' ? { gid: '99' } : field === 'projects' ? [] : null } } : value); mock.duplicate();
    await expect(findAutomationMatch('gmail-asana-tasks', selection('asana'), item('asana'), tokens('asana'), () => {})).rejects.toThrow();
  });
  it('requires an exact notes line, not a title or marker substring', async () => {
    const mock = mockProvider('asana', (call, value) => call.url.pathname.endsWith('/tasks/40') ? { data: { ...value.data, notes: `prefix ${item('asana').marker} suffix` } } : value); mock.duplicate();
    expect(await findAutomationMatch('gmail-asana-tasks', selection('asana'), item('asana'), tokens('asana'), () => {})).toBeUndefined();
  });
  it.each(['name', 'notes', 'workspace', 'projects'])('does not confirm a write with wrong %s', async (field) => {
    const mock = mockProvider('asana', (call, value) => call.init.method === 'POST' && call.url.pathname.endsWith('/tasks') ? { data: { ...value.data, [field]: field === 'projects' ? [{ gid: '99' }] : field === 'workspace' ? { gid: '99' } : 'changed' } } : value);
    await expect(createAutomationItem('gmail-asana-tasks', selection('asana'), item('asana'), tokens('asana'), () => {})).rejects.toThrow('did not confirm'); expect(mock.writes).toHaveLength(1);
  });
});

describe('monday exact body dedup and reviewed schema', () => {
  it.each(['archived-column', 'null-groups', 'null-columns', 'unknown-group-state'])('does not offer unsafe destinations for %s but keeps other boards usable', async (kind) => {
    mockProvider('monday', (call, value) => {
      if (call.query.includes('PotionBoards')) {
        const unavailable: any = board();
        unavailable.id = '99'; unavailable.url = 'https://alice.monday.com/boards/99';
        if (kind === 'archived-column') unavailable.columns[0].archived = true;
        if (kind === 'null-groups') unavailable.groups = null;
        if (kind === 'null-columns') unavailable.columns = null;
        if (kind === 'unknown-group-state') unavailable.groups[0].archived = null;
        value.data.boards.push(unavailable);
      } return value;
    });
    expect((await listAutomationResources('gmail-monday-items', 'destination', tokens('monday'))).map((resource) => resource.id)).toEqual([destination('monday')]);
  });
  it('accepts Main workspace null and empty/long GraphQL names without guessing a destination', async () => {
    mockProvider('monday', (call, value) => {
      if (call.query.includes('PotionBoard')) {
        const current = value.data.boards[0]; current.workspace_id = null; current.name = 'B'.repeat(600); current.groups[0].title = ''; current.columns[0].title = '';
      } return value;
    });
    const resources = await listAutomationResources('gmail-monday-items', 'destination', tokens('monday'));
    expect(resources[0].id).toBe('10:0:30:topics:notes'); expect(resources[0].title.length).toBeLessThanOrEqual(500);
    await expect(verifyAutomationResources('gmail-monday-items', { ...selection('monday'), destinationId: resources[0].id }, tokens('monday'), () => {})).resolves.toBeUndefined();
  });
  it.each(['archived-column', 'unknown-group-state'])('stops before mutation if approved schema becomes %s', async (kind) => {
    const mock = mockProvider('monday', (call, value) => {
      if (call.query.includes('PotionBoard(')) {
        if (kind === 'archived-column') value.data.boards[0].columns[0].archived = true;
        else value.data.boards[0].groups[0].deleted = null;
      } return value;
    });
    await expect(createTask('monday', destination('monday'), item('monday'), tokens('monday'), () => {})).rejects.toThrow('schema changed'); expect(mock.writes).toHaveLength(0);
  });
  it.each(['title-only', 'substring', 'other-group', 'archived'])('does not count %s as an exact duplicate', async (kind) => {
    const mock = mockProvider('monday', (call, value) => {
      if (call.query.includes('PotionItems')) {
        const candidate = value.data.boards[0].items_page.items[0];
        if (kind === 'title-only') candidate.column_values[0].text = '';
        if (kind === 'substring') candidate.column_values[0].text = `prefix ${item('monday').marker} suffix`;
        if (kind === 'other-group') candidate.group.id = 'elsewhere';
        if (kind === 'archived') candidate.state = 'archived';
      } return value;
    }); mock.duplicate();
    expect(await findAutomationMatch('gmail-monday-items', selection('monday'), item('monday'), tokens('monday'), () => {})).toBeUndefined();
  });
  it.each(['missing-column', 'null-content', 'wrong-type', 'duplicate-column'])('stops on %s instead of trusting a matching title', async (kind) => {
    const mock = mockProvider('monday', (call, value) => {
      if (call.query.includes('PotionItems')) {
        const columns = value.data.boards[0].items_page.items[0].column_values;
        if (kind === 'missing-column') columns.splice(0);
        if (kind === 'null-content') columns[0].text = null;
        if (kind === 'wrong-type') columns[0].type = 'text';
        if (kind === 'duplicate-column') columns.push({ ...columns[0] });
      } return value;
    }); mock.duplicate();
    await expect(createAutomationItem('gmail-monday-items', selection('monday'), item('monday'), tokens('monday'), () => {})).rejects.toThrow('inaccessible'); expect(mock.writes).toHaveLength(0);
  });
  it.each(['workspace', 'board', 'archived', 'view', 'group', 'column', 'tenant'])('rejects changed monday %s', async (kind) => {
    mockProvider('monday', (call, value) => {
      if (call.query.includes('PotionBoard(')) {
        const current = value.data.boards[0];
        if (kind === 'workspace') current.workspace_id = '99';
        if (kind === 'board') current.id = '99';
        if (kind === 'archived') current.state = 'archived';
        if (kind === 'view') current.access_level = 'view';
        if (kind === 'group') current.groups[0].archived = true;
        if (kind === 'column') current.columns[0].type = 'text';
        if (kind === 'tenant') current.url = 'https://bob.monday.com/boards/30';
      } return value;
    });
    await expect(verifyAutomationResources('gmail-monday-items', selection('monday'), tokens('monday'), () => {})).rejects.toThrow();
  });
  it('rejects a different token account and never accepts a foreign board', async () => {
    mockProvider('monday', (call, value) => call.query.includes('PotionAccount') ? { data: { account: { id: '99', slug: 'bob' } } } : value);
    await expect(verifyAutomationResources('gmail-monday-items', selection('monday'), tokens('monday'), () => {})).rejects.toThrow();
  });
  it.each(['cursor', '101-items', 'foreign-board'])('stops incomplete or wrong duplicate listing: %s', async (kind) => {
    const mock = mockProvider('monday', (call, value) => {
      if (call.query.includes('PotionItems')) {
        const page = value.data.boards[0].items_page;
        if (kind === 'cursor') page.cursor = 'more';
        if (kind === '101-items') page.items = Array.from({ length: 101 }, () => mondayItem(item('monday')));
        if (kind === 'foreign-board') page.items[0].board.id = '99';
      } return value;
    }); mock.duplicate();
    await expect(findAutomationMatch('gmail-monday-items', selection('monday'), item('monday'), tokens('monday'), () => {})).rejects.toThrow();
  });
  it('checks page two before accepting exactly 100 boards and stops if more exist', async () => {
    mockProvider('monday', (call, value) => call.query.includes('PotionBoards') ? { data: { boards: Array.from({ length: 100 }, () => board()) } } : call.query.includes('PotionMoreBoards') ? { data: { boards: [{ id: '99' }] } } : value);
    await expect(listAutomationResources('gmail-monday-items', 'destination', tokens('monday'))).rejects.toThrow('100-record');
  });
  it.each(['board', 'group', 'state', 'name', 'content', 'duplicate-column', 'url-id', 'tenant', 'partial-errors'])('does not confirm a mutation with wrong %s', async (kind) => {
    const mock = mockProvider('monday', (call, value) => {
      if (call.query.includes('mutation')) {
        const created = value.data.create_item;
        if (kind === 'board') created.board.id = '99';
        if (kind === 'group') created.group.id = 'other';
        if (kind === 'state') created.state = 'archived';
        if (kind === 'name') created.name = 'changed';
        if (kind === 'content') created.column_values[0].text = 'changed';
        if (kind === 'duplicate-column') created.column_values.push({ ...created.column_values[0] });
        if (kind === 'url-id') created.id = '99';
        if (kind === 'tenant') created.url = 'https://bob.monday.com/boards/30/pulses/40';
        if (kind === 'partial-errors') value.errors = [{ message: 'raw secret token provider diagnostic' }];
      } return value;
    });
    const error = await createAutomationItem('gmail-monday-items', selection('monday'), item('monday'), tokens('monday'), () => {}).catch((error: Error) => error);
    expect(error).toBeInstanceOf(AutomationAdapterError); expect(String(error)).not.toMatch(/raw secret|provider diagnostic/); expect(mock.writes).toHaveLength(1);
  });
  it('rejects content above the documented limit without truncation or mutation', async () => {
    const mock = mockProvider('monday');
    await expect(createAutomationItem('gmail-monday-items', selection('monday'), { ...item('monday'), body: `${item('monday').body}${'x'.repeat(2001)}` }, tokens('monday'), () => {})).rejects.toThrow('2,000'); expect(mock.writes).toHaveLength(0);
  });
});

describe('browser-safe provider links', () => {
  it.each(['https://app.asana.com/0/30/list', 'https://app.asana.com/0/30/40', 'https://alice.monday.com/boards/30', 'https://alice-team.monday.com/boards/30/pulses/40'])('allows %s', (url) => expect(automationLink(url)).toBe(true));
  it.each(['http://alice.monday.com/boards/30', 'https://monday.com/boards/30', 'https://api.monday.com/boards/30', 'https://auth.monday.com/boards/30', 'https://localhost.monday.com/boards/30', 'https://internal.monday.com/boards/30', 'https://127.0.0.1/boards/30', 'https://[::1]/boards/30', 'https://10.0.0.1/boards/30', 'https://alice.monday.com.evil.test/boards/30', 'https://user:pass@alice.monday.com/boards/30', 'https://alice.monday.com:8443/boards/30', 'https://alice.monday.com/redirect?to=https://evil.test', 'https://alice.monday.com/boards/30?token=secret', 'https://alice.monday.com/boards/30#secret', 'https://app.asana.com/-/oauth_authorize', 'https://app.asana.com/0/30/40?next=evil', 'https://alice.monday.com\\@evil.test/boards/30'])('blocks %s', (url) => expect(automationLink(url)).toBe(false));
});