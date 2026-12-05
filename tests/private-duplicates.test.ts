import { afterEach, describe, expect, it, vi } from 'vitest';
import { alreadyImported, createIssuePage } from '../src/utils/private-linear-notion';

const parent = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const match = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const elsewhere = 'cccccccc-cccc-4ccc-cccc-cccccccccccc';
const issue = { id: 'issue-id', identifier: 'ABC-1', title: 'Reviewed issue', status: 'Done', url: 'https://linear.app/issue', action: 'create' as const };
const child = (extra: Record<string, unknown> = {}) => ({
  object: 'page', id: match, archived: false, in_trash: false,
  parent: { type: 'page_id', page_id: parent },
  properties: { title: { type: 'title', title: [{ plain_text: 'Imported ABC-1' }] } }, ...extra,
});
const marker = (text = 'PotionDex Linear ID: issue-id', extra = {}) => ({ type: 'paragraph', paragraph: { rich_text: [{ plain_text: text }] }, ...extra });
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
afterEach(() => vi.unstubAllGlobals());

describe('verified duplicate page evidence', () => {
  it('returns a current, active child page only when its exact issue marker is present', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/search')) return json({ results: [child()], has_more: false });
      if (url.endsWith(`/pages/${match}`)) return json(child({ url: 'javascript:alert(1)' }));
      return json({ results: [marker()] });
    }));
    expect(await alreadyImported('test-token', parent.replaceAll('-', '').toUpperCase(), issue, () => {})).toEqual({ id: match, title: 'Imported ABC-1', url: `https://www.notion.so/${match.replaceAll('-', '')}` });
  });

  it.each(['archived', 'in_trash'] as const)('does not match %s pages from search', async (flag) => {
    const fetch = vi.fn(async (url: string) => {
      expect(url).toMatch(/\/search$/);
      return json({ results: [child({ [flag]: true })], has_more: false });
    });
    vi.stubGlobal('fetch', fetch);
    expect(await alreadyImported('test-token', parent, issue, () => {})).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    { archived: true }, { in_trash: true },
    { parent: { type: 'page_id', page_id: elsewhere } },
  ])('does not match stale search results whose current page moved or was trashed: %j', async (change) => {
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/search')) return json({ results: [child()], has_more: false });
      if (url.endsWith(`/pages/${match}`)) return json(child(change));
      throw new Error('Inactive or moved pages must not reach the marker check');
    });
    vi.stubGlobal('fetch', fetch);
    expect(await alreadyImported('test-token', parent, issue, () => {})).toBeUndefined();
  });

  it.each([
    marker('PotionDex Linear ID: different-issue'),
    marker('PotionDex Linear ID: issue-id-extra'),
    marker('PotionDex Linear ID: issue-id', { archived: true }),
    marker('PotionDex Linear ID: issue-id', { in_trash: true }),
  ])('does not count lookalike or inactive markers as evidence: %j', async (block) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/search')) return json({ results: [child()], has_more: false });
      if (url.endsWith(`/pages/${match}`)) return json(child());
      return json({ results: [block] });
    }));
    expect(await alreadyImported('test-token', parent, issue, () => {})).toBeUndefined();
  });

  it.each([403, 404])('fails closed when a search match cannot be revalidated (HTTP %s)', async (status) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/search')
      ? json({ results: [child()], has_more: false }) : json({ error: 'private-details' }, status)));
    await expect(alreadyImported('test-token', parent, issue, () => {})).rejects.toMatchObject({ status });
  });

  it('rejects incomplete pagination instead of silently declaring no duplicate', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ results: [], has_more: true, next_cursor: null })));
    await expect(alreadyImported('test-token', parent, issue, () => {})).rejects.toThrow('incomplete pagination');
  });

  it('rejects incomplete page or paragraph data instead of declaring no duplicate', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ results: [child({ parent: { type: 'page_id' } })], has_more: false })));
    await expect(alreadyImported('test-token', parent, issue, () => {})).rejects.toThrow();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/search')) return json({ results: [child()], has_more: false });
      if (url.endsWith(`/pages/${match}`)) return json(child());
      return json({ results: [{ type: 'paragraph' }] });
    }));
    await expect(alreadyImported('test-token', parent, issue, () => {})).rejects.toThrow();
  });

  it('validates created pages before reporting success', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(child())));
    expect(await createIssuePage('test-token', parent, issue)).toMatchObject({ id: match, title: 'Imported ABC-1' });
    vi.stubGlobal('fetch', vi.fn(async () => json({ id: 'not-a-page-id' })));
    await expect(createIssuePage('test-token', parent, issue)).rejects.toThrow();
    vi.stubGlobal('fetch', vi.fn(async () => json(child({ parent: { type: 'page_id', page_id: elsewhere } }))));
    await expect(createIssuePage('test-token', parent, issue)).rejects.toThrow('did not confirm');
  });
});