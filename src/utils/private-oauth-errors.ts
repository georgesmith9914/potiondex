export type OAuthFailure = 'not_configured' | 'invalid_client' | 'invalid_grant' | 'invalid_request' | 'redirect_mismatch' | 'access_denied' | 'rate_limited' | 'provider_unavailable' | 'network_error' | 'invalid_response' | 'exchange_failed';

export class OAuthExchangeError extends Error {
  constructor(public readonly reason: OAuthFailure, public readonly status?: number) {
    super(reason);
  }
}

// Only known protocol errors cross the provider boundary. Never return error_description,
// raw bodies, authorization codes, tokens, or arbitrary fetch exception messages to the UI.
export async function readOAuthToken(response: Response): Promise<string> {
  const data: unknown = await response.json().catch(() => null);
  const record = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  if (!response.ok) {
    const protocolErrors: Record<string, OAuthFailure> = {
      invalid_client: 'invalid_client', invalid_grant: 'invalid_grant',
      invalid_request: 'invalid_request', invalid_scope: 'invalid_request',
      unauthorized_client: 'invalid_client', redirect_uri_mismatch: 'redirect_mismatch',
      access_denied: 'access_denied', temporarily_unavailable: 'provider_unavailable',
      server_error: 'provider_unavailable',
    };
    const protocol = typeof record.error === 'string' && Object.hasOwn(protocolErrors, record.error) ? protocolErrors[record.error] : undefined;
    const fallback: OAuthFailure = response.status === 401 ? 'invalid_client' : response.status === 429 ? 'rate_limited' : response.status >= 500 ? 'provider_unavailable' : 'exchange_failed';
    throw new OAuthExchangeError(protocol ?? fallback, response.status);
  }
  if (typeof record.access_token !== 'string' || !record.access_token.trim()) throw new OAuthExchangeError('invalid_response', response.status);
  return record.access_token;
}

export function getOAuthErrorDetails(error: string | null, providerHint: string | null, statusHint: string | null = null) {
  const provider = providerHint === 'notion' ? 'Notion' : providerHint === 'linear' ? 'Linear' : 'The service';
  const env = providerHint === 'notion' ? 'NOTION' : providerHint === 'linear' ? 'LINEAR' : null;
  const credentialHint = env ? `${env}_CLIENT_ID and ${env}_CLIENT_SECRET` : 'the OAuth client ID and client secret';
  const notionHint = providerHint === 'notion' ? ' Use the public integration’s OAuth client secret, not an internal integration token.' : '';
  const messages: Record<OAuthFailure, string> = {
    not_configured: `${provider} sign-in is not configured on this server. The site operator needs to set ${credentialHint} in Coolify and redeploy.`,
    invalid_client: `${provider} rejected PotionDex’s app credentials. The site operator needs to check that ${credentialHint} belong to the same OAuth application in Coolify, then redeploy.${notionHint} Reconnecting alone will not fix this.`,
    invalid_grant: `${provider} rejected the authorization code. It may have expired, already been used, or been issued for a different redirect URI. Start a fresh connection below; do not refresh the callback page. If it repeats, the site operator needs to verify the registered callback URI.`,
    invalid_request: `${provider} rejected the sign-in exchange request. The site operator needs to verify the OAuth application's registered callback URI and token-exchange configuration.`,
    redirect_mismatch: `${provider} reported a redirect URI mismatch. The callback registered in the OAuth application must exactly match the URI used to start sign-in, including any query string.`,
    access_denied: `${provider} authorization was not completed or access was denied. Start a fresh connection and approve the pages or permissions you want to share.`,
    rate_limited: `${provider} is receiving too many sign-in requests. Wait a little, then start a fresh connection.`,
    provider_unavailable: `${provider} could not complete sign-in right now. Try a fresh connection shortly; no pages were created by this sign-in attempt.`,
    network_error: `${provider} could not be reached to finish sign-in. Start a fresh connection. If it repeats, the site operator needs to check outbound HTTPS connectivity from the container.`,
    invalid_response: `${provider} returned an unexpected sign-in response without a usable access token. Start a fresh connection; if it repeats, the site operator needs to review the OAuth configuration.`,
    exchange_failed: `${provider} did not complete the secure sign-in exchange. Start a fresh connection. If it repeats, share only the diagnostic reference below with the site operator—not the full callback URL.`,
  };
  let reason: OAuthFailure = 'exchange_failed';
  let status = statusHint && /^[45]\d{2}$/.test(statusHint) ? statusHint : null;
  const candidate = error?.startsWith('oauth_') ? error.slice(6) : '';
  if (Object.hasOwn(messages, candidate)) reason = candidate as OAuthFailure;
  // Recognize older deployments' safe error strings without reflecting arbitrary query text.
  else if (error === 'Authorization was not completed') reason = 'access_denied';
  else if (error === 'Notion OAuth is not configured' || error === 'Linear OAuth is not configured') reason = 'not_configured';
  else {
    const legacy = error?.match(/^(?:Notion|Linear) token exchange failed: ([45]\d{2})$/);
    if (legacy) {
      status = legacy[1];
      if (status === '401') reason = 'invalid_client';
      else if (status === '429') reason = 'rate_limited';
      else if (status.startsWith('5')) reason = 'provider_unavailable';
    }
  }
  return {
    title: `${provider === 'The service' ? 'This ingredient' : provider} isn’t connected yet`,
    detail: messages[reason],
    reference: `${env?.toLowerCase() ?? 'oauth'}/${reason}${status ? `/HTTP-${status}` : ''}`,
  };
}