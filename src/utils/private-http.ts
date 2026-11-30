export function privateJson(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Vary': 'Cookie' },
  });
}

// Require an exact trusted origin, including for non-browser callers.
export function isPrivateMutation(request: Request) {
  const origin = process.env.OAUTH_REDIRECT_BASE || new URL(request.url).origin;
  return request.headers.get('origin') === new URL(origin).origin;
}