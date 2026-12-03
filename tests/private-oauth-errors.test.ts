import { describe, expect, it } from 'vitest';
import { getOAuthErrorDetails, readOAuthToken } from '../src/utils/private-oauth-errors';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('safe OAuth failure diagnostics', () => {
  it('accepts a usable access token but rejects malformed success responses', async () => {
    expect(await readOAuthToken(json({ access_token: 'test-token' }))).toBe('test-token');
    for (const body of [{}, { access_token: 123 }, { access_token: '' }, { access_token: '  ' }]) {
      await expect(readOAuthToken(json(body))).rejects.toMatchObject({ reason: 'invalid_response' });
    }
  });

  it.each([
    ['invalid_client', 'invalid_client', 400],
    ['invalid_grant', 'invalid_grant', 400],
    ['invalid_request', 'invalid_request', 400],
    ['redirect_uri_mismatch', 'redirect_mismatch', 400],
    ['unauthorized_client', 'invalid_client', 401],
    ['access_denied', 'access_denied', 403],
    ['unknown-provider-error', 'exchange_failed', 400],
    ['unknown-provider-error', 'invalid_client', 401],
    ['unknown-provider-error', 'rate_limited', 429],
    ['unknown-provider-error', 'provider_unavailable', 503],
  ])('classifies %s safely as %s (HTTP %s)', async (error, reason, status) => {
    const failure = readOAuthToken(json({ error, error_description: 'private-response-details', access_token: 'private-token' }, Number(status)));
    await expect(failure).rejects.toMatchObject({ reason, status, message: reason });
  });

  it('handles non-JSON failures without surfacing response bodies', async () => {
    await expect(readOAuthToken(new Response('<html>private-response-details</html>', { status: 502 }))).rejects.toMatchObject({ reason: 'provider_unavailable', status: 502 });
  });

  it('shows actionable credential guidance for both current and legacy failures', () => {
    for (const error of ['oauth_invalid_client', 'Notion token exchange failed: 401']) {
      const details = getOAuthErrorDetails(error, 'notion', '401');
      expect(details.title).toBe('Notion isn’t connected yet');
      expect(details.detail).toContain('NOTION_CLIENT_ID and NOTION_CLIENT_SECRET');
      expect(details.detail).toContain('not an internal integration token');
      expect(details.reference).toBe('notion/invalid_client/HTTP-401');
    }
  });

  it('distinguishes rejected codes from configuration and network failures', () => {
    expect(getOAuthErrorDetails('oauth_invalid_grant', 'notion', '400').detail).toContain('expired, already been used, or been issued for a different redirect URI');
    expect(getOAuthErrorDetails('oauth_not_configured', 'notion').detail).toContain('in Coolify and redeploy');
    expect(getOAuthErrorDetails('oauth_network_error', 'linear').detail).toContain('outbound HTTPS connectivity');
    expect(getOAuthErrorDetails('Notion token exchange failed: 400', 'notion').reference).toBe('notion/exchange_failed/HTTP-400');
  });

  it.each(['<img src=x onerror=alert(1)>private-token', 'oauth___proto__', 'oauth_constructor'])('never reflects arbitrary query text: %s', (error) => {
    const details = getOAuthErrorDetails(error, 'private-provider-details', 'private-status-details');
    expect(details.reference).toBe('oauth/exchange_failed');
    expect(JSON.stringify(details)).not.toContain(error);
    expect(JSON.stringify(details)).not.toContain('private-provider-details');
    expect(JSON.stringify(details)).not.toContain('private-status-details');
  });
});