import type { PrivateProvider } from './private-session';

export const oauthProviders = {
  linear: { name: 'Linear', env: 'LINEAR', authorize: 'https://linear.app/oauth/authorize', token: 'https://api.linear.app/oauth/token' },
  notion: { name: 'Notion', env: 'NOTION', authorize: 'https://api.notion.com/v1/oauth/authorize', token: 'https://api.notion.com/v1/oauth/token' },
  slack: { name: 'Slack', env: 'SLACK', authorize: 'https://slack.com/oauth/v2/authorize', token: 'https://slack.com/api/oauth.v2.access' },
  github: { name: 'GitHub', env: 'GITHUB_OAUTH', authorize: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token' },
  calendar: { name: 'Google Calendar', env: 'GOOGLE', authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token' },
  gmail: { name: 'Gmail', env: 'GOOGLE', authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token' },
  hubspot: { name: 'HubSpot', env: 'HUBSPOT', authorize: 'https://app.hubspot.com/oauth/authorize', token: 'https://api.hubapi.com/oauth/v1/token' },
  asana: { name: 'Asana', env: 'ASANA', authorize: 'https://app.asana.com/-/oauth_authorize', token: 'https://app.asana.com/-/oauth_token' },
  // Verified against the official OAuth 2.1 guide and authorization-server metadata.
  monday: { name: 'monday.com', env: 'MONDAY', authorize: 'https://auth.monday.com/oauth2/authorize', token: 'https://auth.monday.com/oauth_ms/oauth/token' },
} as const;

export function isPrivateProvider(value: string | null): value is PrivateProvider {
  return value !== null && Object.hasOwn(oauthProviders, value);
}

// returnTo is sealed in server-held state, never taken from callback scope/potion queries.
export function getPrivateOAuthScopes(provider: PrivateProvider, returnTo: string): string[] {
  switch (provider) {
    case 'linear': return ['/private/brew/slack-linear-intake', '/private/brew/gmail-linear-tasks'].includes(returnTo) ? ['read', 'write'] : ['read'];
    case 'notion': return []; // Capabilities and page sharing are configured in the public integration.
    case 'asana': return ['workspaces:read', 'teams:read', 'projects:read', 'tasks:read', 'tasks:write'];
    case 'monday': return ['account:read', 'boards:read', 'boards:write'];
    case 'slack': return returnTo === '/private/brew/github-slack-digest'
      ? ['channels:read', 'groups:read', 'channels:history', 'groups:history', 'chat:write']
      : ['channels:read', 'groups:read', 'channels:history', 'groups:history', 'users:read'];
    // Classic OAuth has no private-repository read-only scope. Adapters never write GitHub.
    case 'github': return ['repo'];
    case 'calendar': return ['https://www.googleapis.com/auth/calendar.readonly'];
    case 'gmail': return returnTo === '/private/brew/hubspot-gmail-followup'
      ? ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose']
      : ['https://www.googleapis.com/auth/gmail.readonly'];
    case 'hubspot': return ['crm.objects.deals.read', 'crm.objects.contacts.read'];
  }
}

export type OAuthFailure = 'not_configured' | 'invalid_client' | 'invalid_grant' | 'invalid_request' | 'redirect_mismatch' | 'access_denied' | 'rate_limited' | 'provider_unavailable' | 'network_error' | 'invalid_response' | 'exchange_failed';

export class OAuthExchangeError extends Error {
  constructor(public readonly reason: OAuthFailure, public readonly status?: number) {
    super(reason);
  }
}

// Only known protocol errors cross the provider boundary. Never return error_description,
// raw bodies, authorization codes, tokens, or arbitrary fetch exception messages to the UI.
export async function readOAuthGrant(response: Response, provider?: PrivateProvider): Promise<{ token: string; expiresIn?: number; scopes?: string[]; userId?: string }> {
  const data: unknown = await response.json().catch(() => null);
  const record = data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : {};
  if (!response.ok || Object.hasOwn(record, 'error') || record.ok === false || record.status === 'error') {
    const protocolErrors: Record<string, OAuthFailure> = {
      invalid_client: 'invalid_client', invalid_grant: 'invalid_grant',
      invalid_request: 'invalid_request', invalid_scope: 'invalid_request',
      unauthorized_client: 'invalid_client', redirect_uri_mismatch: 'redirect_mismatch',
      access_denied: 'access_denied', temporarily_unavailable: 'provider_unavailable',
      server_error: 'provider_unavailable',
      bad_redirect_uri: 'redirect_mismatch', bad_verification_code: 'invalid_grant',
      incorrect_client_credentials: 'invalid_client', invalid_client_id: 'invalid_client',
      invalid_code: 'invalid_grant', invalid_auth: 'access_denied', token_revoked: 'access_denied',
      ratelimited: 'rate_limited',
    };
    const protocol = typeof record.error === 'string' && Object.hasOwn(protocolErrors, record.error) ? protocolErrors[record.error] : undefined;
    const fallback: OAuthFailure = response.status === 401 ? 'invalid_client' : response.status === 429 ? 'rate_limited' : response.status >= 500 ? 'provider_unavailable' : 'exchange_failed';
    throw new OAuthExchangeError(protocol ?? fallback, response.status);
  }
  const user = record.authed_user;
  const grant = provider === 'slack'
    ? user && typeof user === 'object' && !Array.isArray(user) ? user as Record<string, unknown> : {}
    : record;
  const token = grant.access_token;
  if (typeof token !== 'string' || token.length > 16_000 || !/^[^\s\x00-\x1f\x7f]+$/.test(token)) throw new OAuthExchangeError('invalid_response', response.status);
  if (provider === 'slack' && (record.ok !== true || grant.token_type !== 'user' || !token.startsWith('xoxp-') || typeof grant.id !== 'string' || !/^[UW][A-Z0-9]{2,30}$/.test(grant.id))) {
    throw new OAuthExchangeError('invalid_response', response.status);
  }
  if (grant.token_type !== undefined && (typeof grant.token_type !== 'string' || !['bearer', 'user'].includes(grant.token_type.toLowerCase()))) {
    throw new OAuthExchangeError('invalid_response', response.status);
  }
  if ((provider === 'asana' || provider === 'monday') && (typeof grant.token_type !== 'string' || grant.token_type.toLowerCase() !== 'bearer')) throw new OAuthExchangeError('invalid_response', response.status);
  const expires = grant.expires_in;
  const expiresIn = expires === undefined ? undefined : typeof expires === 'number' ? expires : typeof expires === 'string' && /^\d+$/.test(expires) ? Number(expires) : NaN;
  if (expiresIn !== undefined && (!Number.isFinite(expiresIn) || expiresIn <= 0 || expiresIn > Number.MAX_SAFE_INTEGER / 1000)) throw new OAuthExchangeError('invalid_response', response.status);
  if ((provider === 'asana' || provider === 'monday') && !Number.isSafeInteger(expiresIn)) throw new OAuthExchangeError('invalid_response', response.status);
  const scope = grant.scope;
  const scopes = typeof scope === 'string' ? scope.split(/[\s,]+/).filter(Boolean)
    : Array.isArray(scope) && scope.every((entry) => typeof entry === 'string') ? scope as string[] : undefined;
  if (scope !== undefined && !scopes) throw new OAuthExchangeError('invalid_response', response.status);
  // Deliberately project only access-token metadata; never retain refresh_token or raw data.
  return { token, expiresIn, scopes, ...(provider === 'slack' ? { userId: grant.id as string } : {}) };
}

export async function readOAuthToken(response: Response): Promise<string> {
  return (await readOAuthGrant(response)).token;
}

export function getOAuthErrorDetails(error: string | null, providerHint: string | null, statusHint: string | null = null) {
  const config = isPrivateProvider(providerHint) ? oauthProviders[providerHint] : undefined;
  const provider = config?.name ?? 'The service';
  const env = config?.env ?? null;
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