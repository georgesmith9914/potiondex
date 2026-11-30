export type PrivateProvider = 'linear' | 'notion';

export type PrivateSession = {
  id: string;
  createdAt: number;
  expiresAt: number;
  providers: Partial<Record<PrivateProvider, string>>;
};

type OAuthState = {
  provider: PrivateProvider;
  sessionId: string;
  expiresAt: number;
};

const SESSION_TTL_MS = 20 * 60 * 1000;
const STATE_TTL_MS = 10 * 60 * 1000;

const memoryKey = Symbol.for('PotionDex.privateOAuthMemory');

function getMemory(): {
  sessions: Map<string, PrivateSession>;
  states: Map<string, OAuthState>;
} {
  const root = globalThis as typeof globalThis & { [memoryKey]?: { sessions: Map<string, PrivateSession>; states: Map<string, OAuthState> } };
  if (!root[memoryKey]) root[memoryKey] = { sessions: new Map(), states: new Map() };
  return root[memoryKey]!;
}

export function getCookie(request: Request, name: string) {
  const cookie = request.headers.get('cookie') ?? '';
  const match = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  if (!match) return undefined;
  try { return decodeURIComponent(match.slice(name.length + 1)); } catch { return undefined; }
}

export function secureCookiePart(redirectBase: string) {
  return redirectBase.startsWith('https://') ? '; Secure' : '';
}

export function purgeExpiredPrivateMemory(now = Date.now()) {
  const memory = getMemory();
  for (const [id, session] of memory.sessions) {
    if (session.expiresAt <= now) memory.sessions.delete(id);
  }
  for (const [state, pending] of memory.states) {
    if (pending.expiresAt <= now) memory.states.delete(state);
  }
}

export function getOrCreatePrivateSession(request: Request, now = Date.now()) {
  purgeExpiredPrivateMemory(now);
  const memory = getMemory();
  const existingId = getCookie(request, 'pd_private_session');
  if (existingId) {
    const existing = memory.sessions.get(existingId);
    if (existing && existing.expiresAt > now) return existing;
    if (existingId) memory.sessions.delete(existingId);
  }

  const session: PrivateSession = {
    id: crypto.randomUUID(),
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    providers: {},
  };
  memory.sessions.set(session.id, session);
  return session;
}

export function getPrivateSession(request: Request, now = Date.now()) {
  purgeExpiredPrivateMemory(now);
  const id = getCookie(request, 'pd_private_session');
  if (!id) return undefined;
  return getMemory().sessions.get(id);
}

export function clearPrivateSession(request: Request) {
  const id = getCookie(request, 'pd_private_session');
  if (id) getMemory().sessions.delete(id);
}

export function createOAuthState(provider: PrivateProvider, sessionId: string, now = Date.now()) {
  purgeExpiredPrivateMemory(now);
  const state = crypto.randomUUID();
  getMemory().states.set(state, { provider, sessionId, expiresAt: now + STATE_TTL_MS });
  return state;
}

export function consumeOAuthState(state: string, provider: PrivateProvider, sessionId: string, now = Date.now()) {
  purgeExpiredPrivateMemory(now);
  const memory = getMemory();
  const pending = memory.states.get(state);
  if (!pending) return false;
  memory.states.delete(state);
  return pending.provider === provider && pending.sessionId === sessionId && pending.expiresAt > now;
}

export function setProviderToken(sessionId: string, provider: PrivateProvider, token: string, now = Date.now()) {
  purgeExpiredPrivateMemory(now);
  const session = getMemory().sessions.get(sessionId);
  if (!session) return false;
  session.providers[provider] = token;
  session.expiresAt = now + SESSION_TTL_MS;
  return true;
}

export function clearProviderTokens(sessionId: string) {
  const session = getMemory().sessions.get(sessionId);
  if (!session) return;
  session.providers = {};
  getMemory().sessions.delete(sessionId);
}
