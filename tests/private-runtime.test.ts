import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearPrivateSession, consumeOAuthState, createOAuthState, getOrCreatePrivateSession, getPrivateSession, renewPrivateSession, setProviderToken } from '../src/utils/private-session';
import { GET as listPages, POST as selectPage } from '../src/pages/api/private/destinations';
import { GET as status } from '../src/pages/api/private/status';
import { POST as sync } from '../src/pages/api/private/sync';
import { POST as disconnect } from '../src/pages/api/private/disconnect';
import { GET as startOAuth } from '../src/pages/api/private/oauth/start';
import { GET as callback } from '../src/pages/api/private/oauth/callback';
import { POST as preview } from '../src/pages/api/private/preview';
import type { PrivateSession } from '../src/utils/private-session';
import type { BrewIssue } from '../src/utils/private-plan';

const origin = 'https://potiondex.test';
const pageA = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const pageB = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const requests: Request[] = [];

function request(path: string, sessionId?: string, body?: unknown, requestOrigin = origin) {
  return new Request(`${origin}/api/private/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(sessionId ? { cookie: `pd_private_session=${sessionId}` } : {}),
      origin: requestOrigin, 'Content-Type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
function context(req: Request) {
  return { request: req, url: new URL(req.url) } as Parameters<typeof listPages>[0];
}
function user(name: string) {
  const session = getOrCreatePrivateSession(request('status'));
  setProviderToken(session.id, 'notion', `notion-${name}`);
  setProviderToken(session.id, 'linear', `linear-${name}`);
  requests.push(request('status', session.id));
  return session;
}
function page(id: string, title: string) {
  return { object: 'page', id, properties: { title: { type: 'title', title: [{ plain_text: title }] } } };
}
const json = (value: unknown, statusCode = 200) => new Response(JSON.stringify(value), { status: statusCode });
const childPage = (id: string, parent: string, title = 'Imported issue') => ({ ...page(id, title), parent: { type: 'page_id', page_id: parent } });
const marker = (id: string) => ({ type: 'paragraph', paragraph: { rich_text: [{ plain_text: `PotionDex Linear ID: ${id}` }] } });
const issue = (id = 'stable-id'): BrewIssue => ({ id, identifier: 'ABC-1', title: 'Reviewed issue', url: 'https://linear.app/issue', status: 'In progress', action: 'create' });
// Execution-only tests start from a server-reviewed snapshot; preview gets its own tests below.
function approve(session: PrivateSession, issues = [issue()]) {
  session.brewPlan = { id: crypto.randomUUID(), destination: session.notionDestination!, issues, expiresAt: Date.now() + 300_000 };
  return { destinationId: session.notionDestination!.id, previewId: session.brewPlan.id };
}

afterEach(() => {
  requests.splice(0).forEach((req) => clearPrivateSession(req));
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('isolated user destinations', () => {
  it('lists only pages authorized by the current user token and forwards pagination', async () => {
    const alice = user('alice');
    const bob = user('bob');
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const token = (init.headers as Record<string, string>).Authorization;
      return json({ results: [token === 'Bearer notion-alice' ? page(pageA, 'Alice inbox') : page(pageB, 'Bob inbox')], has_more: true, next_cursor: 'next-page' });
    });
    vi.stubGlobal('fetch', fetch);
    const a = await (await listPages(context(request('destinations?query=inbox&cursor=previous', alice.id)))).json();
    const b = await (await listPages(context(request('destinations', bob.id)))).json();
    expect(a.destinations).toEqual([{ id: pageA, title: 'Alice inbox' }]);
    expect(b.destinations).toEqual([{ id: pageB, title: 'Bob inbox' }]);
    expect(a.nextCursor).toBe('next-page');
    expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toMatchObject({ query: 'inbox', start_cursor: 'previous' });
  });

  it('keeps selection and status separate for two users', async () => {
    const alice = user('alice');
    const bob = user('bob');
    vi.stubGlobal('fetch', vi.fn(async () => json(page(pageA, 'Alice inbox'))));
    expect((await selectPage(context(request('destinations', alice.id, { pageId: pageA })))).status).toBe(200);
    const a = await (await status(context(request('status', alice.id)))).json();
    const b = await (await status(context(request('status', bob.id)))).json();
    expect(a.destination).toEqual({ id: pageA, title: 'Alice inbox' });
    expect(b.destination).toBeNull();
    expect(JSON.stringify(a)).not.toContain('notion-alice');
    expect(a.configured).not.toHaveProperty('notionParentPage');
  });

  it('rejects another user’s page ID when the current token lacks access', async () => {
    const bob = user('bob');
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer notion-bob');
      return json({ error: 'not found' }, 404);
    });
    vi.stubGlobal('fetch', fetch);
    expect((await selectPage(context(request('destinations', bob.id, { pageId: pageA })))).status).toBe(403);
    expect(bob.notionDestination).toBeUndefined();
  });

  it('rejects unauthenticated, malformed, archived and cross-origin selections', async () => {
    const alice = user('alice');
    expect((await selectPage(context(request('destinations', undefined, { pageId: pageA })))).status).toBe(401);
    expect((await selectPage(context(request('destinations', alice.id, { pageId: '../../other' })))).status).toBe(400);
    expect((await selectPage(context(request('destinations', alice.id, { pageId: pageA }, 'https://evil.test')))).status).toBe(403);
    vi.stubGlobal('fetch', vi.fn(async () => json({ ...page(pageA, 'Old page'), archived: true })));
    expect((await selectPage(context(request('destinations', alice.id, { pageId: pageA })))).status).toBe(403);
  });

  it('does not save a stale selection after disconnect', async () => {
    const alice = user('alice');
    vi.stubGlobal('fetch', vi.fn(async () => {
      clearPrivateSession(request('status', alice.id));
      return json(page(pageA, 'Alice inbox'));
    }));
    expect((await selectPage(context(request('destinations', alice.id, { pageId: pageA })))).status).toBe(409);
    expect(alice.notionDestination).toBeUndefined();
  });

  it('clears destination on Notion reconnection, expiry, and disconnect without touching other users', async () => {
    const alice = user('alice');
    const bob = user('bob');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    setProviderToken(alice.id, 'notion', 'new-notion');
    expect(alice.notionDestination).toBeUndefined();
    expect((await disconnect(context(request('disconnect', alice.id, {})))).status).toBe(200);
    expect(getPrivateSession(request('status', alice.id))).toBeUndefined();
    expect(getPrivateSession(request('status', bob.id))).toBe(bob);
    bob.expiresAt = Date.now() - 1;
    expect((await listPages(context(request('destinations', bob.id)))).status).toBe(401);
  });
});

describe('destination-scoped execution', () => {
  it('requires selection and matching explicit confirmation, ignoring any old global destination', async () => {
    const alice = user('alice');
    vi.stubEnv('NOTION_PARENT_PAGE_ID', pageB);
    expect((await sync(context(request('sync', alice.id, { destinationId: pageB })))).status).toBe(400);
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    expect((await sync(context(request('sync', alice.id, { destinationId: pageB })))).status).toBe(400);
    expect((await sync(context(request('sync', alice.id, { destinationId: pageA }, 'https://evil.test')))).status).toBe(403);
  });

  it('keeps connections and destination for another brew without replaying approval or duplicating writes', async () => {
    vi.stubEnv('OAUTH_REDIRECT_BASE', origin);
    const alice = user('alice');
    const bob = user('bob');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    alice.expiresAt = Date.now() + 60_000;
    const oldExpiry = alice.expiresAt;
    let writes = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(init.body as string) : null;
      if (url.endsWith(`/pages/${pageA}`)) return json(page(pageA, 'Alice inbox'));
      if (url.includes('linear.app')) {
        expect((init.headers as Record<string, string>).Authorization).toBe('Bearer linear-alice');
        return json({ data: { issues: { nodes: [{ id: 'stable-issue-id', identifier: 'ABC-1', title: 'An issue', url: 'https://linear.app/issue' }] } } });
      }
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer notion-alice');
      if (url.endsWith('/search')) {
        // Same identifier in another destination must not suppress the write.
        return json({ results: [childPage(pageB, writes ? pageA : pageB)], has_more: false, next_cursor: null });
      }
      if (url.endsWith(`/pages/${pageB}`)) return json(childPage(pageB, pageA));
      if (url.includes('/children')) return json({ results: [marker('stable-issue-id')] });
      if (url.endsWith('/pages')) {
        writes++;
        expect(body.parent.page_id).toBe(pageA);
        expect(body.children[0].paragraph.rich_text[0].text.content).toBe('PotionDex Linear ID: stable-issue-id');
        return json(childPage(pageB, pageA, '[ABC-1] An issue'));
      }
      throw new Error(`Unexpected API request: ${url}`);
    }));
    const peek = await preview(context(request('preview', alice.id, { destinationId: pageA })));
    expect(peek.status).toBe(200);
    const { plan } = await peek.json();
    const response = await sync(context(request('sync', alice.id, { destinationId: pageA, previewId: plan.id })));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ createdCount: 1, connectionsRetained: true, sessionExpiresAt: alice.expiresAt });
    expect(writes).toBe(1);
    expect(getPrivateSession(request('status', alice.id))).toBe(alice);
    expect(alice.expiresAt).toBeGreaterThan(oldExpiry);
    expect(alice.brewPlan).toBeUndefined();
    expect(response.headers.get('set-cookie')).toContain(`pd_private_session=${alice.id}; Path=/api/private; HttpOnly; SameSite=Lax; Max-Age=1200; Secure`);
    expect(getPrivateSession(request('status', bob.id))).toBe(bob);
    expect((await sync(context(request('sync', alice.id, { destinationId: pageA, previewId: plan.id })))).status).toBe(409);
    const again = await preview(context(request('preview', alice.id, { destinationId: pageA })));
    expect(again.status).toBe(200);
    const fresh = (await again.json()).plan;
    expect(fresh.id).not.toBe(plan.id);
    const second = await sync(context(request('sync', alice.id, { destinationId: pageA, previewId: fresh.id })));
    expect(await second.json()).toMatchObject({ createdCount: 0, skippedCount: 1, connectionsRetained: true });
    expect(writes).toBe(1);
  });

  it('revalidates access before reading or writing and retains connections but consumes approval on failure', async () => {
    const alice = user('alice');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    const fetch = vi.fn(async () => json({ secret: 'private-provider-details' }, 403));
    vi.stubGlobal('fetch', fetch);
    const response = await sync(context(request('sync', alice.id, approve(alice))));
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('private-provider-details');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(getPrivateSession(request('status', alice.id))).toBe(alice);
    expect(alice.brewPlan).toBeUndefined();
    expect(alice.running).toBe(false);
  });

  it('rejects concurrent syncs and destination changes while a run is active', async () => {
    const alice = user('alice');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    alice.running = true;
    expect((await sync(context(request('sync', alice.id, { destinationId: pageA })))).status).toBe(409);
    expect((await selectPage(context(request('destinations', alice.id, { pageId: pageB })))).status).toBe(409);
  });

  it('finds stable duplicate markers on later search pages only inside the destination', async () => {
    const alice = user('alice');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    let searches = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith(`/pages/${pageA}`)) return json(page(pageA, 'Alice inbox'));
      if (url.includes('linear.app')) return json({ data: { issues: { nodes: [{ id: 'stable-id', identifier: 'ABC-1', title: 'Renamed issue', url: 'https://linear.app/issue' }] } } });
      if (url.endsWith('/search')) {
        searches++;
        if (searches === 1) return json({ results: [childPage(pageB, pageB)], has_more: true, next_cursor: 'cursor-2' });
        expect(JSON.parse(init.body as string).start_cursor).toBe('cursor-2');
        return json({ results: [childPage(pageB, pageA)], has_more: false, next_cursor: null });
      }
      if (url.endsWith(`/pages/${pageB}`)) return json(childPage(pageB, pageA));
      if (url.includes('/children')) return json({ results: [marker('stable-id')] });
      throw new Error('Must not create a duplicate');
    }));
    const response = await sync(context(request('sync', alice.id, approve(alice))));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ skippedCount: 1, createdCount: 0 });
    expect(searches).toBe(2);
  });

  it('requires a new preview instead of blindly skipping or creating when a reviewed match disappeared', async () => {
    const alice = user('alice');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    const body = approve(alice, [{ ...issue(), action: 'skip' }]);
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith(`/pages/${pageA}`)) return json(page(pageA, 'Alice inbox'));
      if (url.endsWith('/search')) return json({ results: [], has_more: false });
      throw new Error('No writes are approved for this disappeared match');
    });
    vi.stubGlobal('fetch', fetch);
    const response = await sync(context(request('sync', alice.id, body)));
    expect(response.status).toBe(502);
    const data = await response.json();
    expect(data).toMatchObject({ createdCount: 0, skippedCount: 0 });
    expect(data.error).toContain('previously matched Notion page');
    expect(data.connectionsRetained).toBe(true);
    expect(getPrivateSession(request('status', alice.id))).toBe(alice);
    expect(alice.brewPlan).toBeUndefined();
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/pages'))).toBe(false);
  });

  it('preflights a later reviewed Skip before writing an earlier Create', async () => {
    const alice = user('alice');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    const approval = approve(alice, [issue('new-issue'), { ...issue('lost-match'), identifier: 'ABC-2', action: 'skip' }]);
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith(`/pages/${pageA}`)) return json(page(pageA, 'Alice inbox'));
      if (url.endsWith('/search')) return json({ results: [], has_more: false });
      throw new Error('No write or source fetch may precede Skip preflight');
    });
    vi.stubGlobal('fetch', fetch);
    const response = await sync(context(request('sync', alice.id, approval)));
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ createdCount: 0, skippedCount: 0, partial: false, connectionsRetained: true });
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/pages') || url.includes('linear.app'))).toBe(false);
    expect(alice.brewPlan).toBeUndefined();
    expect(alice.running).toBe(false);
  });

  it('reports partial completion without leaking provider error bodies', async () => {
    const alice = user('alice');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    let writes = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith(`/pages/${pageA}`)) return json(page(pageA, 'Alice inbox'));
      if (url.includes('linear.app')) return json({ data: { issues: { nodes: [1, 2].map((id) => ({ id: `issue-${id}`, identifier: `ABC-${id}`, title: 'Issue', url: 'https://linear.app/issue' })) } } });
      if (url.endsWith('/search')) return json({ results: [], has_more: false, next_cursor: null });
      if (url.endsWith('/pages')) return ++writes === 1 ? json(childPage(pageB, pageA)) : json({ secret: 'private-provider-details' }, 403);
      throw new Error('Unexpected API request');
    }));
    const response = await sync(context(request('sync', alice.id, approve(alice, [issue('issue-1'), { ...issue('issue-2'), identifier: 'ABC-2' }]))));
    expect(response.status).toBe(502);
    const data = await response.json();
    expect(data).toMatchObject({ partial: true, createdCount: 1, issueCount: 2 });
    expect(JSON.stringify(data)).not.toContain('private-provider-details');
    expect(getPrivateSession(request('status', alice.id))).toBe(alice);
    expect(alice.brewPlan).toBeUndefined();
  });

  it.each(['disconnect', 'expiry'])('never resurrects a session after %s during an in-flight write', async (end) => {
    const alice = user('alice');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith(`/pages/${pageA}`)) return json(page(pageA, 'Alice inbox'));
      if (url.endsWith('/search')) return json({ results: [], has_more: false });
      if (url.endsWith('/pages')) {
        if (end === 'disconnect') clearPrivateSession(request('status', alice.id));
        else alice.expiresAt = Date.now() - 1;
        return json(childPage(pageB, pageA));
      }
      throw new Error('Unexpected request');
    }));
    const response = await sync(context(request('sync', alice.id, approve(alice))));
    expect(await response.json()).toMatchObject({ createdCount: 1, connectionsRetained: false, sessionExpiresAt: null });
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(getPrivateSession(request('status', alice.id))).toBeUndefined();
  });

  it('renews only live sessions for twenty minutes and rejects expired or cleared sessions', () => {
    const alice = user('alice');
    const now = Date.now();
    expect(renewPrivateSession(alice, now)).toBe(true);
    expect(alice.expiresAt).toBe(now + 20 * 60_000);
    expect(getPrivateSession(request('status', alice.id), alice.expiresAt - 1)).toBe(alice);
    expect(renewPrivateSession(alice, alice.expiresAt)).toBe(false);
    const bob = user('bob');
    clearPrivateSession(request('status', bob.id));
    expect(renewPrivateSession(bob)).toBe(false);
  });
});

describe('read-only, destination-bound brew previews', () => {
  it('previews actual issue details and Create/Skip outcomes without writing pages', async () => {
    const alice = user('alice');
    const bob = user('bob');
    alice.notionDestination = { id: pageA, title: 'Old name' };
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith(`/pages/${pageA}`)) return json(page(pageA, 'Weekly notes'));
      if (url.includes('linear.app')) {
        expect((init.headers as Record<string, string>).Authorization).toBe('Bearer linear-alice');
        return json({ data: { issues: { nodes: [
          { ...issue('fresh'), state: { name: 'In progress' } },
          { ...issue('imported'), identifier: 'ABC-2', state: { name: 'Done' } },
        ] } } });
      }
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer notion-alice');
      if (url.endsWith('/search')) {
        const query = JSON.parse(init.body as string).query;
        return json({ results: query === 'ABC-2' ? [childPage(pageB, pageA)] : [], has_more: false });
      }
      if (url.endsWith(`/pages/${pageB}`)) return json(childPage(pageB, pageA));
      if (url.includes('/children')) return json({ results: [marker('imported')] });
      throw new Error('Preview must not create pages');
    });
    vi.stubGlobal('fetch', fetch);
    const response = await preview(context(request('preview', alice.id, { destinationId: pageA })));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const { plan } = await response.json();
    expect(plan.destination).toEqual({ id: pageA, title: 'Weekly notes' });
    expect(plan.issues).toMatchObject([{ id: 'fresh', title: 'Reviewed issue', status: 'In progress', action: 'create' }, { id: 'imported', status: 'Done', action: 'skip' }]);
    expect(plan.issues[1].existingPage).toEqual({ id: pageB, title: 'Imported issue', url: `https://www.notion.so/${pageB.replaceAll('-', '')}` });
    expect(plan.expiresAt).toBeLessThanOrEqual(Date.now() + 300_000);
    expect(alice.brewPlan?.id).toBe(plan.id);
    expect(bob.brewPlan).toBeUndefined();
    expect(alice.running).toBe(false);
    expect(JSON.stringify(await (await status(context(request('status', alice.id)))).json())).not.toContain('Reviewed issue');
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/pages'))).toHaveLength(0);
  });

  it('guards previews against missing connections, a foreign destination, cross-origin requests, and concurrent runs', async () => {
    const alice = user('alice');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await preview(context(request('preview', undefined, { destinationId: pageA })))).status).toBe(401);
    expect((await preview(context(request('preview', alice.id, { destinationId: pageB })))).status).toBe(409);
    expect((await preview(context(request('preview', alice.id, { destinationId: pageA }, 'https://evil.test')))).status).toBe(403);
    expect((await preview(context(request('preview', alice.id, { destinationId: pageA, issues: [] })))).status).toBe(400);
    alice.running = true;
    expect((await preview(context(request('preview', alice.id, { destinationId: pageA })))).status).toBe(409);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('requires a fresh preview owned by this session and rejects client-injected issues', async () => {
    const alice = user('alice');
    const bob = user('bob');
    alice.notionDestination = bob.notionDestination = { id: pageA, title: 'Shared inbox' };
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await sync(context(request('sync', alice.id, { destinationId: pageA })))).status).toBe(409);
    const aliceApproval = approve(alice);
    approve(bob);
    expect((await sync(context(request('sync', bob.id, aliceApproval)))).status).toBe(409);
    expect((await sync(context(request('sync', alice.id, { ...aliceApproval, issues: [issue('injected')] })))).status).toBe(400);
    alice.brewPlan!.expiresAt = Date.now() - 1;
    expect((await sync(context(request('sync', alice.id, aliceApproval)))).status).toBe(409);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('invalidates reviewed snapshots when an account or destination changes', async () => {
    const alice = user('alice');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    approve(alice);
    setProviderToken(alice.id, 'linear', 'new-linear');
    expect(alice.brewPlan).toBeUndefined();
    approve(alice);
    vi.stubGlobal('fetch', vi.fn(async () => json(page(pageB, 'Different home'))));
    expect((await selectPage(context(request('destinations', alice.id, { pageId: pageB })))).status).toBe(200);
    expect(alice.brewPlan).toBeUndefined();
    expect(alice.notionDestination?.id).toBe(pageB);
  });

  it('never fetches unreviewed issues during execution and rechecks duplicates before creating', async () => {
    const alice = user('alice');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    const approval = approve(alice, [issue('approved'), { ...issue('already-there'), identifier: 'ABC-2', action: 'skip' }]);
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith(`/pages/${pageA}`)) return json(page(pageA, 'Alice inbox'));
      if (url.endsWith('/search')) return json({ results: [childPage(pageB, pageA)], has_more: false });
      if (url.endsWith(`/pages/${pageB}`)) return json(childPage(pageB, pageA));
      if (url.includes('/children')) return json({ results: [marker('approved'), marker('already-there')] });
      throw new Error('No extra Linear reads or unapproved Notion writes');
    });
    vi.stubGlobal('fetch', fetch);
    const response = await sync(context(request('sync', alice.id, approval)));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      issueCount: 2, skippedCount: 2, createdCount: 0,
      skipped: [
        { id: 'approved', identifier: 'ABC-1', page: { id: pageB, title: 'Imported issue', url: `https://www.notion.so/${pageB.replaceAll('-', '')}` } },
        { id: 'already-there', identifier: 'ABC-2', page: { id: pageB } },
      ],
    });
    expect(fetch.mock.calls.some(([url]) => url.includes('linear.app') || url.endsWith('/pages'))).toBe(false);
    expect(alice.brewPlan).toBeUndefined();
  });

  it('discards the old preview on provider failure without leaking provider details or writing', async () => {
    const alice = user('alice');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    approve(alice);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('linear.app')
      ? json({ errors: [{ message: 'private-provider-details' }] })
      : json(page(pageA, 'Alice inbox'))));
    const response = await preview(context(request('preview', alice.id, { destinationId: pageA })));
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('private-provider-details');
    expect(alice.brewPlan).toBeUndefined();
    expect(alice.running).toBe(false);
    expect(getPrivateSession(request('status', alice.id))).toBe(alice);
  });

  it('never saves a preview after the user clears the session mid-read', async () => {
    const alice = user('alice');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('linear.app')) {
        clearPrivateSession(request('status', alice.id));
        return json({ data: { issues: { nodes: [] } } });
      }
      return json(page(pageA, 'Alice inbox'));
    }));
    expect((await preview(context(request('preview', alice.id, { destinationId: pageA })))).status).toBe(502);
    expect(alice.brewPlan).toBeUndefined();
    expect(getPrivateSession(request('status', alice.id))).toBeUndefined();
  });

  it('handles an empty batch truthfully and keeps connections until explicit disconnect', async () => {
    const alice = user('alice');
    alice.notionDestination = { id: pageA, title: 'Alice inbox' };
    const fetch = vi.fn(async (url: string) => url.includes('linear.app')
      ? json({ data: { issues: { nodes: [] } } })
      : json(page(pageA, 'Alice inbox')));
    vi.stubGlobal('fetch', fetch);
    const response = await preview(context(request('preview', alice.id, { destinationId: pageA })));
    const { plan } = await response.json();
    expect(plan.issues).toEqual([]);
    const finished = await sync(context(request('sync', alice.id, { destinationId: pageA, previewId: plan.id })));
    expect(await finished.json()).toMatchObject({ issueCount: 0, createdCount: 0, skippedCount: 0 });
    expect(getPrivateSession(request('status', alice.id))).toBe(alice);
    expect(alice.brewPlan).toBeUndefined();
    await disconnect(context(request('disconnect', alice.id, {})));
    expect(getPrivateSession(request('status', alice.id))).toBeUndefined();
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/pages'))).toBe(false);
  });
});

describe('OAuth session isolation', () => {
  it('binds one-use OAuth state to both provider and session', () => {
    const alice = user('alice');
    const bob = user('bob');
    const state = createOAuthState('notion', alice.id);
    expect(consumeOAuthState(state, 'notion', bob.id)).toBe(false);
    expect(consumeOAuthState(state, 'linear', alice.id)).toBe(false);
    expect(consumeOAuthState(state, 'notion', alice.id)).toBe(true);
    expect(consumeOAuthState(state, 'notion', alice.id)).toBe(false);
  });

  it('starts OAuth with runtime app credentials and a session cookie', async () => {
    vi.stubEnv('NOTION_CLIENT_ID', 'app-id');
    vi.stubEnv('OAUTH_REDIRECT_BASE', origin);
    const response = await startOAuth(context(request('oauth/start?provider=notion')));
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('location')!);
    expect(location.searchParams.get('client_id')).toBe('app-id');
    expect(location.searchParams.get('state')).toBeTruthy();
    const cookie = response.headers.get('set-cookie')!;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    const id = cookie.match(/pd_private_session=([^;]+)/)![1];
    requests.push(request('status', id));
  });

  it.each(['notion', 'linear'] as const)('completes %s OAuth when the provider query parameter is omitted', async (provider) => {
    vi.stubEnv('OAUTH_REDIRECT_BASE', origin);
    vi.stubEnv(`${provider.toUpperCase()}_CLIENT_ID`, 'test-client-id');
    vi.stubEnv(`${provider.toUpperCase()}_CLIENT_SECRET`, 'test-client-secret');
    const start = await startOAuth(context(request(`oauth/start?provider=${provider}`)));
    const authorize = new URL(start.headers.get('location')!);
    const state = authorize.searchParams.get('state')!;
    const id = start.headers.get('set-cookie')!.match(/pd_private_session=([^;]+)/)![1];
    requests.push(request('status', id));
    const callbackRequest = request(`oauth/callback?code=test-code&state=${state}`, id);
    callbackRequest.headers.set('cookie', `pd_private_session=${id}; pd_oauth_state=${state}`);
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(provider === 'notion' ? 'https://api.notion.com/v1/oauth/token' : 'https://api.linear.app/oauth/token');
      const body = provider === 'notion' ? JSON.parse(init.body as string) : Object.fromEntries(new URLSearchParams(init.body as string));
      // Token exchange must use the exact original authorization redirect URI,
      // not the provider-less callback URL returned by the authorization server.
      expect(body.redirect_uri).toBe(authorize.searchParams.get('redirect_uri'));
      expect(body.redirect_uri).toBe(`${origin}/api/private/oauth/callback?provider=${provider}`);
      expect(body.code).toBe('test-code');
      return json({ access_token: 'test-access-token' });
    });
    vi.stubGlobal('fetch', fetch);
    const response = await callback(context(callbackRequest));
    expect(response.status).toBe(302);
    const destination = new URL(response.headers.get('location')!);
    expect(destination.pathname).toBe('/private/linear-notion');
    expect(destination.searchParams.get('connected')).toBe('1');
    expect(destination.searchParams.get('provider')).toBe(provider);
    expect(getPrivateSession(callbackRequest)?.providers[provider]).toBe('test-access-token');
    expect(response.headers.get('set-cookie')).toContain('pd_oauth_state=;');
    expect(response.headers.get('location')).not.toContain('test-access-token');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect((await callback(context(callbackRequest))).status).toBe(400);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('preserves support for callbacks that include the correct provider hint', async () => {
    const alice = user('alice');
    const state = createOAuthState('notion', alice.id);
    vi.stubEnv('NOTION_CLIENT_ID', 'test-client-id');
    vi.stubEnv('NOTION_CLIENT_SECRET', 'test-client-secret');
    const req = request(`oauth/callback?provider=notion&code=test-code&state=${state}`, alice.id);
    req.headers.set('cookie', `pd_private_session=${alice.id}; pd_oauth_state=${state}`);
    vi.stubGlobal('fetch', vi.fn(async () => json({ access_token: 'new-test-token' })));
    expect((await callback(context(req))).status).toBe(302);
    expect(alice.providers.notion).toBe('new-test-token');
    expect(alice.providers.linear).toBe('linear-alice');
  });

  it.each(['linear', 'unknown', ''])('rejects a conflicting or invalid provider hint "%s" without consuming valid state', async (hint) => {
    const alice = user('alice');
    const state = createOAuthState('notion', alice.id);
    const req = request(`oauth/callback?provider=${hint}&code=test-code&state=${state}`, alice.id);
    req.headers.set('cookie', `pd_private_session=${alice.id}; pd_oauth_state=${state}`);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await callback(context(req))).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
    expect(consumeOAuthState(state, 'notion', alice.id)).toBe(true);
  });

  it.each(['missing-cookie', 'mismatched-cookie', 'expired-state', 'unknown-state', 'missing-session'] as const)('rejects provider-less callbacks with %s before token exchange', async (failure) => {
    const alice = user('alice');
    const state = failure === 'unknown-state' ? 'unknown-state' : createOAuthState('notion', alice.id, failure === 'expired-state' ? Date.now() - 11 * 60_000 : Date.now());
    const req = request(`oauth/callback?code=test-code&state=${state}`, failure === 'missing-session' ? undefined : alice.id);
    req.headers.set('cookie', `${failure === 'missing-session' ? '' : `pd_private_session=${alice.id}; `}${failure === 'missing-cookie' ? '' : `pd_oauth_state=${failure === 'mismatched-cookie' ? 'different-state' : state}`}`);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const response = await callback(context(req));
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('OAuth state mismatch or expired session');
    expect(fetch).not.toHaveBeenCalled();
    expect(alice.providers.notion).toBe('notion-alice');
  });

  it.each([
    ['state=test-state', 'code'],
    ['code=test-code', 'state'],
    ['', 'code, state'],
  ])('explains missing callback fields without reflecting sensitive values: %s', async (query, missing) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const response = await callback(context(request(`oauth/callback?${query}`)));
    expect(response.status).toBe(400);
    const text = await response.text();
    expect(text).toContain(`missing ${missing}`);
    expect(text).not.toContain('test-code');
    expect(text).not.toContain('test-state');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [400, 'invalid_grant', 'oauth_invalid_grant'],
    [400, 'invalid_client', 'oauth_invalid_client'],
    [400, 'invalid_request', 'oauth_invalid_request'],
    [401, 'unknown', 'oauth_invalid_client'],
    [429, 'unknown', 'oauth_rate_limited'],
  ])('returns actionable safe Notion errors and preserves Linear (HTTP %s, %s)', async (statusCode, error, expected) => {
    const alice = user('alice');
    delete alice.providers.notion;
    const state = createOAuthState('notion', alice.id);
    vi.stubEnv('NOTION_CLIENT_ID', 'test-client-id');
    vi.stubEnv('NOTION_CLIENT_SECRET', 'test-client-secret');
    const req = request(`oauth/callback?code=test-code&state=${state}`, alice.id);
    req.headers.set('cookie', `pd_private_session=${alice.id}; pd_oauth_state=${state}`);
    vi.stubGlobal('fetch', vi.fn(async () => json({ error, error_description: 'private-provider-details', access_token: 'private-token' }, Number(statusCode))));
    const response = await callback(context(req));
    expect(response.status).toBe(302);
    const location = response.headers.get('location')!;
    const url = new URL(location);
    expect(url.searchParams.get('error')).toBe(expected);
    expect(url.searchParams.get('status')).toBe(String(statusCode));
    expect(url.searchParams.get('provider')).toBe('notion');
    expect(location).not.toContain('private-provider-details');
    expect(location).not.toContain('private-token');
    expect(location).not.toContain('test-code');
    expect(alice.providers.notion).toBeUndefined();
    expect(alice.providers.linear).toBe('linear-alice');
  });

  it('does not expose raw fetch exceptions on a failed Notion exchange', async () => {
    const alice = user('alice');
    const state = createOAuthState('notion', alice.id);
    vi.stubEnv('NOTION_CLIENT_ID', 'test-client-id');
    vi.stubEnv('NOTION_CLIENT_SECRET', 'test-client-secret');
    const req = request(`oauth/callback?code=test-code&state=${state}`, alice.id);
    req.headers.set('cookie', `pd_private_session=${alice.id}; pd_oauth_state=${state}`);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('private-network-details'); }));
    const response = await callback(context(req));
    expect(response.headers.get('location')).toContain('error=oauth_network_error');
    expect(response.headers.get('location')).not.toContain('private-network-details');
  });

  it.each(['provider=notion&', ''])('rejects a callback carrying another session’s state before token exchange (%s)', async (providerQuery) => {
    const alice = user('alice');
    const bob = user('bob');
    const state = createOAuthState('notion', alice.id);
    const req = request(`oauth/callback?${providerQuery}code=code&state=${state}`, bob.id);
    req.headers.set('cookie', `pd_private_session=${bob.id}; pd_oauth_state=${state}`);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await callback(context(req))).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });
});