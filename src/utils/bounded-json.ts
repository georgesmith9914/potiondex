export const MAX_PUBLISH_BODY_BYTES = 128 * 1024;

export class BoundedJsonError extends Error {
  constructor(public readonly status: 400 | 413) {
    super(status === 413 ? 'Request body too large' : 'Invalid JSON body');
  }
}

// Cancellation must not delay rejection, even if the source cannot finish cancelling.
function cancel(stream: ReadableStream<Uint8Array> | ReadableStreamDefaultReader<Uint8Array> | null) {
  if (stream) void stream.cancel().catch(() => {});
}

export async function readBoundedJson(request: Request): Promise<unknown> {
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    const length = Number(declared);
    if (!/^\d+$/.test(declared) || !Number.isSafeInteger(length)) {
      cancel(request.body);
      throw new BoundedJsonError(400);
    }
    if (length > MAX_PUBLISH_BODY_BYTES) {
      cancel(request.body);
      throw new BoundedJsonError(413);
    }
  }

  if (!request.body) throw new BoundedJsonError(400);
  const reader = request.body.getReader();
  // Retain at most the byte budget, independent of chunk sizes/counts or header claims.
  const bytes = new Uint8Array(MAX_PUBLISH_BODY_BYTES);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > MAX_PUBLISH_BODY_BYTES - size) {
        cancel(reader);
        throw new BoundedJsonError(413);
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)));
  } catch (error) {
    if (error instanceof BoundedJsonError) throw error;
    throw new BoundedJsonError(400);
  } finally {
    reader.releaseLock();
  }
}