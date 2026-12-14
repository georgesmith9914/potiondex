import { describe, expect, it, vi } from 'vitest';
import { BoundedJsonError, MAX_PUBLISH_BODY_BYTES, readBoundedJson } from '../src/utils/bounded-json';

const encoder = new TextEncoder();
function streamed(chunks: Uint8Array[], length?: string) {
  let index = 0;
  const cancel = vi.fn();
  const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
    if (index < chunks.length) controller.enqueue(chunks[index++]);
    else controller.close();
  });
  const request = new Request('https://potiondex.test/api/publish', {
    method: 'POST',
    headers: length === undefined ? {} : { 'Content-Length': length },
    body: new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 }),
    duplex: 'half',
  } as RequestInit & { duplex: 'half' });
  return { request, cancel, pull };
}

describe('bounded streaming JSON', () => {
  it.each([undefined, String(MAX_PUBLISH_BODY_BYTES), '0'])('accepts exactly the byte limit with length %s', async (length) => {
    const bytes = encoder.encode(`"${'x'.repeat(MAX_PUBLISH_BODY_BYTES - 2)}"`);
    const { request, cancel } = streamed([bytes.subarray(0, 100), bytes.subarray(100)], length);
    expect(await readBoundedJson(request)).toBe('x'.repeat(MAX_PUBLISH_BODY_BYTES - 2));
    expect(cancel).not.toHaveBeenCalled();
    expect(request.body?.locked).toBe(false);
  });

  it('decodes UTF-8 characters split across chunks and accepts their exact byte limit', async () => {
    const value = '🍵'.repeat((MAX_PUBLISH_BODY_BYTES - 4) / 4);
    const bytes = encoder.encode(`"${value}"  `);
    expect(bytes.byteLength).toBe(MAX_PUBLISH_BODY_BYTES);
    const { request } = streamed([bytes.subarray(0, 3), bytes.subarray(3, 6), bytes.subarray(6)]);
    expect(await readBoundedJson(request)).toBe(value);
  });

  it.each([undefined, '1', String(MAX_PUBLISH_BODY_BYTES)])('cancels actual overflow despite length %s', async (length) => {
    const { request, cancel, pull } = streamed([
      encoder.encode(' '.repeat(MAX_PUBLISH_BODY_BYTES)),
      encoder.encode('x'),
      encoder.encode('never read'),
    ], length);
    await expect(readBoundedJson(request)).rejects.toMatchObject({ status: 413, message: 'Request body too large' });
    expect(cancel).toHaveBeenCalledOnce();
    expect(pull).toHaveBeenCalledTimes(2);
    expect(request.body?.locked).toBe(false);
  });

  it('counts multibyte bytes rather than JavaScript characters', async () => {
    const text = `"${'é'.repeat(MAX_PUBLISH_BODY_BYTES / 2)}"`;
    expect(text.length).toBeLessThan(MAX_PUBLISH_BODY_BYTES);
    const { request, cancel } = streamed([encoder.encode(text)]);
    await expect(readBoundedJson(request)).rejects.toMatchObject({ status: 413 });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('rejects oversized declared length before pulling the body', async () => {
    const { request, cancel, pull } = streamed([encoder.encode('{}')], String(MAX_PUBLISH_BODY_BYTES + 1));
    await expect(readBoundedJson(request)).rejects.toMatchObject({ status: 413 });
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(['', '-1', '+1', '1.5', 'NaN', 'Infinity', '1e3', '0x10', '1, 2', '9007199254740992', '9'.repeat(400)])('rejects invalid Content-Length %j without reading', async (length) => {
    const { request, cancel, pull } = streamed([encoder.encode('{}')], length);
    await expect(readBoundedJson(request)).rejects.toMatchObject({ status: 400, message: 'Invalid JSON body' });
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(['', '{"private-data":', 'not-json-secret'])('sanitizes malformed JSON %j', async (text) => {
    const { request } = streamed([encoder.encode(text)]);
    await expect(readBoundedJson(request)).rejects.toEqual(new BoundedJsonError(400));
  });

  it('sanitizes stream failures', async () => {
    const request = new Request('https://potiondex.test', {
      method: 'POST', duplex: 'half',
      body: new ReadableStream({ start(controller) { controller.error(new Error('private-source-data')); } }),
    } as RequestInit & { duplex: 'half' });
    await expect(readBoundedJson(request)).rejects.toEqual(new BoundedJsonError(400));
  });

  it('does not await cancellation or expose its rejection', async () => {
    for (const result of ['pending', 'rejected']) {
      const request = new Request('https://potiondex.test', {
        method: 'POST', duplex: 'half',
        body: new ReadableStream({
          pull(controller) { controller.enqueue(new Uint8Array(MAX_PUBLISH_BODY_BYTES + 1)); },
          cancel() { return result === 'pending' ? new Promise<void>(() => {}) : Promise.reject(new Error('private-cancel-data')); },
        }, { highWaterMark: 0 }),
      } as RequestInit & { duplex: 'half' });
      await expect(readBoundedJson(request)).rejects.toEqual(new BoundedJsonError(413));
    }
  });
});