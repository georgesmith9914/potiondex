import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../src/pages/api/publish';
import recipe from '../src/data/potions/8-am-reality-check.json';
import { MAX_PUBLISH_BODY_BYTES } from '../src/utils/bounded-json';

const github = vi.hoisted(() => ({
  get: vi.fn(), getRef: vi.fn(), createRef: vi.fn(), createOrUpdateFileContents: vi.fn(), create: vi.fn(), auth: vi.fn(),
}));
vi.mock('octokit', () => ({ Octokit: class {
  constructor(options: unknown) { github.auth(options); }
  rest = { repos: { get: github.get, createOrUpdateFileContents: github.createOrUpdateFileContents }, git: { getRef: github.getRef, createRef: github.createRef }, pulls: { create: github.create } };
} }));
function send(body: unknown = recipe) {
  return POST({ request: new Request('https://potiondex.test/api/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), clientAddress: randomUUID() } as Parameters<typeof POST>[0]);
}
function configured() {
  vi.stubEnv('GITHUB_TOKEN', 'runtime-only-operator-token');
  vi.stubEnv('GITHUB_REPO_OWNER', 'test-owner');
  vi.stubEnv('GITHUB_REPO_NAME', 'test-repo');
  github.get.mockResolvedValue({ data: { default_branch: 'main' } });
  github.getRef.mockResolvedValue({ data: { object: { sha: 'verified-base-sha' } } });
  github.createRef.mockResolvedValue({});
  github.createOrUpdateFileContents.mockResolvedValue({});
  github.create.mockResolvedValue({ data: { html_url: 'https://github.com/test-owner/test-repo/pull/1', number: 1 } });
}
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); vi.useRealTimers(); });

describe('runtime-only community publishing', () => {
  it('fails closed without runtime credentials and never calls GitHub', async () => {
    vi.stubEnv('GITHUB_TOKEN', ''); vi.stubEnv('GITHUB_REPO_OWNER', ''); vi.stubEnv('GITHUB_REPO_NAME', '');
    expect((await send()).status).toBe(503);
    expect(github.auth).not.toHaveBeenCalled();
  });
  it('reads deployment credentials at request time, not build/import time', async () => {
    configured();
    const response = await send();
    expect(response.status).toBe(201);
    expect(github.auth).toHaveBeenCalledWith({ auth: 'runtime-only-operator-token' });
    expect(github.get).toHaveBeenCalledWith({ owner: 'test-owner', repo: 'test-repo' });
    const write = github.createOrUpdateFileContents.mock.calls[0][0];
    expect(write.path).toBe(`src/data/potions/${recipe.id}.json`);
    expect(JSON.parse(Buffer.from(write.content, 'base64').toString('utf8'))).toMatchObject({ id: recipe.id });
    expect(JSON.stringify(write)).not.toContain('runtime-only-operator-token');
    vi.stubEnv('GITHUB_TOKEN', '');
    expect((await send()).status).toBe(503);
    expect(github.auth).toHaveBeenCalledTimes(1);
  });
  it.each(['get', 'getRef', 'createRef', 'createOrUpdateFileContents', 'create'] as const)('does not expose raw %s errors or falsely promise rollback', async (step) => {
    configured();
    github[step].mockRejectedValueOnce(new Error('raw-private-response token=secret-provider-token'));
    const response = await send();
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(text).not.toMatch(/raw-private-response|secret-provider-token/);
    expect(text).toContain('may already exist');
  });
  it('rejects unverified ingredient/tool names before any GitHub request', async () => {
    configured();
    expect((await send({ ...recipe, ingredients: [{ ingredient_id: 'attacker-url', allowed_tools: ['do-anything'] }] })).status).toBe(400);
    expect((await send({ ...recipe, ingredients: [{ ingredient_id: recipe.ingredients[0].ingredient_id, allowed_tools: ['do-anything'] }] })).status).toBe(400);
    expect(github.auth).not.toHaveBeenCalled();
  });
});

function sendStream(text: string, length?: string, clientAddress = randomUUID()) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  const cancel = vi.fn();
  const request = new Request('https://potiondex.test/api/publish', {
    method: 'POST', duplex: 'half',
    headers: { 'Content-Type': 'application/json', ...(length === undefined ? {} : { 'Content-Length': length }) },
    body: new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.byteLength) { controller.close(); return; }
        controller.enqueue(bytes.subarray(offset, offset + 4096));
        offset += 4096;
      },
      cancel,
    }, { highWaterMark: 0 }),
  } as RequestInit & { duplex: 'half' });
  return { response: POST({ request, clientAddress } as Parameters<typeof POST>[0]), cancel };
}

describe('public publish request bounds', () => {
  it('publishes valid JSON at exactly 128 KiB without a Content-Length', async () => {
    configured();
    const json = JSON.stringify(recipe);
    const padding = MAX_PUBLISH_BODY_BYTES - new TextEncoder().encode(json).byteLength;
    const { response, cancel } = sendStream(json + ' '.repeat(padding));
    expect((await response).status).toBe(201);
    expect(github.create).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
  });

  it.each([undefined, '1', String(MAX_PUBLISH_BODY_BYTES), String(MAX_PUBLISH_BODY_BYTES + 1)])('rejects oversized streamed bodies with length %s before GitHub', async (length) => {
    configured();
    const { response, cancel } = sendStream('🍵'.repeat(MAX_PUBLISH_BODY_BYTES / 4 + 1), length);
    const result = await response;
    expect(result.status).toBe(413);
    expect(result.headers.get('Content-Type')).toBe('application/json');
    expect(await result.json()).toEqual({ error: 'Request body too large' });
    expect(cancel).toHaveBeenCalledOnce();
    for (const call of Object.values(github)) expect(call).not.toHaveBeenCalled();
  });

  it.each(['NaN', 'Infinity', '-1', '1.5'])('sanitizes invalid Content-Length %s before GitHub', async (length) => {
    configured();
    const { response, cancel } = sendStream(JSON.stringify(recipe), length);
    const result = await response;
    expect(result.status).toBe(400);
    expect(await result.json()).toEqual({ error: 'Invalid JSON body' });
    expect(cancel).toHaveBeenCalledOnce();
    for (const call of Object.values(github)) expect(call).not.toHaveBeenCalled();
  });

  it('keeps malformed JSON as a sanitized 400 without GitHub calls', async () => {
    configured();
    const result = await sendStream('{"secret-raw-data":').response;
    expect(result.status).toBe(400);
    expect(await result.json()).toEqual({ error: 'Invalid JSON body' });
    for (const call of Object.values(github)) expect(call).not.toHaveBeenCalled();
  });

  it('retains the five attempts per IP per rolling minute behavior', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2030-01-01'));
    const address = randomUUID();
    for (let i = 0; i < 5; i++) expect((await sendStream('invalid', undefined, address).response).status).toBe(400);
    const blocked = await sendStream('invalid', undefined, address).response;
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBe('60');
    vi.advanceTimersByTime(60_000);
    expect((await sendStream('invalid', undefined, address).response).status).toBe(400);
    expect(github.auth).not.toHaveBeenCalled();
  });

  it('fails closed at the IP cap without evicting active limits, then prunes stale entries', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2031-01-01'));
    const existing = randomUUID();
    for (let i = 0; i < 1024; i++) {
      expect((await sendStream('invalid', undefined, i === 0 ? existing : randomUUID()).response).status).toBe(400);
    }
    const newcomer = randomUUID();
    expect((await sendStream('invalid', undefined, newcomer).response).status).toBe(429);
    for (let i = 0; i < 4; i++) expect((await sendStream('invalid', undefined, existing).response).status).toBe(400);
    expect((await sendStream('invalid', undefined, existing).response).status).toBe(429);
    vi.advanceTimersByTime(60_000);
    expect((await sendStream('invalid', undefined, newcomer).response).status).toBe(400);
    expect(github.auth).not.toHaveBeenCalled();
  });
});