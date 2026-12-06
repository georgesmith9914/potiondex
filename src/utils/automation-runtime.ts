import { z } from 'zod';
import { getAutomation, hostedPath } from './automation-catalog';
import { AutomationAdapterError, createAutomationItem, findAutomationMatch, listAutomationResources, previewAutomation, verifyAutomationResources } from './automation-adapters';
import type { AutomationId, AutomationProvider, Resource, Tokens } from './automation-adapters';
import { assertBrewSession, claimBrew } from './private-linear-notion';
import { isPrivateMutation, privateJson } from './private-http';
import { getPrivateSession, renewPrivateSession, secureCookiePart } from './private-session';
import type { AutomationPlan, PrivateSession } from './private-session';
import { getPrivateOAuthScopes, oauthProviders } from './private-oauth-errors';

const resourceId = z.string().min(1).max(500).regex(/^[^\s\x00-\x1f\x7f]+$/);
const selectionSchema = z.object({
  sourceId: resourceId, destinationId: resourceId,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((date) => {
    const time = Date.parse(`${date}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
  }),
}).strict();
const approvalSchema = z.object({ previewId: z.string().uuid() }).strict();
const actions = ['status', 'resources', 'preview', 'run'] as const;
const PLAN_TTL = 5 * 60_000;

class RuntimeError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}
function safeMessage(error: unknown) {
  return error instanceof RuntimeError || error instanceof AutomationAdapterError ? error.message
    : 'The brew stopped before verification finished. A failed write may have completed. Check the destination before taking a fresh preview; nothing was rolled back and no automatic retry was made.';
}
function connected(session: PrivateSession | undefined, provider: AutomationProvider, id: AutomationId) {
  if (!session?.providers[provider] || session.expiresAt <= Date.now()) return false;
  const expiry = session.providerExpiresAt?.[provider];
  if (expiry !== undefined && expiry <= Date.now()) return false;
  const required = getPrivateOAuthScopes(provider, hostedPath(id)!);
  return required.every((scope) => session.providerScopes?.[provider]?.includes(scope));
}
function guard(request: Request, session: PrivateSession, providers: AutomationProvider[], id: AutomationId, tokens: Tokens) {
  return () => {
    // The legacy lock and this identity guard own the SAME session and 20-slot budget.
    try { assertBrewSession(request, session); }
    catch { throw new RuntimeError('Your session ended. Reconnect before taking a fresh preview.'); }
    if (providers.some((provider) => session.providers[provider] !== tokens[provider] || !connected(session, provider, id))) {
      throw new RuntimeError('A connection changed or expired. Reconnect with the required permissions and take a fresh preview.');
    }
  };
}
function json(data: unknown, status = 200) {
  const response = privateJson(data, status);
  response.headers.set('Vary', 'Cookie, Origin');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
function renew(request: Request, session: PrivateSession, assertActive: () => void, data: Record<string, unknown>, status = 200) {
  let connectionsRetained = false;
  try { assertActive(); connectionsRetained = renewPrivateSession(session); } catch { /* Never revive cleared/changed/expired credentials. */ }
  const response = json({ ...data, connectionsRetained, sessionExpiresAt: connectionsRetained ? session.expiresAt : null }, status);
  if (connectionsRetained) {
    const base = process.env.OAUTH_REDIRECT_BASE || new URL(request.url).origin;
    response.headers.append('Set-Cookie', `pd_private_session=${encodeURIComponent(session.id)}; Path=/api/private; HttpOnly; SameSite=Lax; Max-Age=1200${secureCookiePart(base)}`);
  }
  return response;
}
function sameResource(provider: AutomationProvider, a: string, b: string) {
  return provider === 'notion' ? a.replaceAll('-', '').toLowerCase() === b.replaceAll('-', '').toLowerCase() : a === b;
}

// Only deterministic provider operations and ephemeral reviewed snapshots; no LLM,
// MCP proxy, logging, retry, durable storage, or client-supplied write content.
export async function automationRoute(request: Request, rawId?: string, action?: string): Promise<Response> {
  const automation = getAutomation(rawId ?? '');
  let rejectionSession: PrivateSession | undefined;
  let rejectionGuard: (() => void) | undefined;
  const reject = (error: string, status: number) => {
    const data = { ...(action === 'run' ? { issueCount: 0, createdCount: 0, skippedCount: 0, created: [], skipped: [], destination: null, connectionsRetained: false, sessionExpiresAt: null } : {}), error };
    // A rejected approval is not a disconnect either. Renew only after origin,
    // scope, session and idle-state checks, never on an untrusted request.
    return action === 'run' && rejectionSession && rejectionGuard
      ? renew(request, rejectionSession, rejectionGuard, data, status) : json(data, status);
  };
  if (!automation || !actions.includes(action as typeof actions[number])) return reject('Unknown automation or action.', 404);
  const id = automation.id as AutomationId;
  const expectedMethod = action === 'status' || action === 'resources' ? 'GET' : 'POST';
  if (request.method !== expectedMethod) {
    const response = reject('Method not allowed.', 405);
    response.headers.set('Allow', expectedMethod);
    return response;
  }
  if (request.method === 'POST') {
    try { if (!isPrivateMutation(request)) return reject('Untrusted request origin.', 403); }
    catch { return reject('The private request origin is not configured correctly.', 503); }
  }
  const session = getPrivateSession(request);
  const providers = [automation.sourceProvider, automation.destinationProvider];
  if (action === 'status') {
    return json({
      configured: Object.fromEntries(providers.map((provider) => {
        const env = oauthProviders[provider].env;
        return [provider, !!(process.env[`${env}_CLIENT_ID`] && process.env[`${env}_CLIENT_SECRET`])];
      })),
      connected: Object.fromEntries(providers.map((provider) => [provider, connected(session, provider, id)])),
      expiresAt: session?.expiresAt ?? null, running: !!session?.running,
    });
  }
  let kind: 'source' | 'destination' | undefined;
  if (action === 'resources') {
    const query = new URL(request.url).searchParams;
    const parsed = z.enum(['source', 'destination']).safeParse(query.get('kind'));
    if (!parsed.success || query.getAll('kind').length !== 1 || [...query.keys()].some((key) => key !== 'kind')) return reject('Choose source or destination resources.', 400);
    kind = parsed.data;
  }
  const requiredProviders = kind ? [kind === 'source' ? automation.sourceProvider : automation.destinationProvider] : providers;
  if (!session || requiredProviders.some((provider) => !connected(session, provider, id))) {
    if (session && !session.running) delete session.automationPlan;
    return reject('Connect the required services with this potion’s permissions first.', 401);
  }
  if (session.running) return reject('A brew is already running for this session.', 409);
  const tokens: Tokens = Object.fromEntries(requiredProviders.map((provider) => [provider, session.providers[provider]]));
  const assertActive = guard(request, session, requiredProviders, id, tokens);
  // Read-only resource listing still shares the global budget and forbids reconnects.
  if (kind) {
    const release = claimBrew(session);
    if (!release) return reject('The brew station is busy. Try again shortly.', 429);
    try {
      assertActive();
      const resources = await listAutomationResources(id, kind, tokens, assertActive);
      assertActive();
      return json({ resources });
    } catch (error) {
      delete session.automationPlan;
      return json({ error: safeMessage(error) }, error instanceof RuntimeError ? error.status : 502);
    } finally { release(); }
  }
  // Changing selection (even a failed preview request) discards old approval.
  if (action === 'preview') { delete session.automationPlan; delete session.brewPlan; }
  const payload: unknown = await request.json().catch(() => null);
  try { assertActive(); } catch (error) { return reject(safeMessage(error), 409); }
  if (session.running) return reject('A brew is already running for this session.', 409);
  if (action === 'run') { rejectionSession = session; rejectionGuard = assertActive; }
  if (action === 'preview') {
    const selection = selectionSchema.safeParse(payload);
    if (!selection.success) return reject('Choose a source, destination, and valid YYYY-MM-DD date only.', 400);
    const release = claimBrew(session);
    if (!release) return reject('The brew station is busy. Try again shortly.', 429);
    // Another preview can finish while this request is parsing. Clear it only
    // after acquiring the shared lock as well, so a failed new choice cannot replay it.
    delete session.automationPlan;
    delete session.brewPlan;
    try {
      assertActive();
      const sources = await listAutomationResources(id, 'source', tokens, assertActive);
      assertActive();
      const destinations = await listAutomationResources(id, 'destination', tokens, assertActive);
      assertActive();
      const source = sources.find((resource) => sameResource(automation.sourceProvider, resource.id, selection.data.sourceId));
      const destination = destinations.find((resource) => sameResource(automation.destinationProvider, resource.id, selection.data.destinationId));
      if (!source || !destination) throw new RuntimeError('The selected resources are no longer authorized. Choose again and take a fresh preview.', 403);
      const canonicalSelection = { ...selection.data, sourceId: source.id, destinationId: destination.id };
      const items = await previewAutomation(id, canonicalSelection, tokens, assertActive);
      assertActive();
      const expiresAt = Math.min(Date.now() + PLAN_TTL, session.expiresAt, ...providers.map((provider) => session.providerExpiresAt?.[provider] ?? Infinity));
      const plan: AutomationPlan = { id: crypto.randomUUID(), potionId: id, expiresAt, selection: canonicalSelection, source, destination, items };
      assertActive();
      session.automationPlan = plan;
      return json({ plan });
    } catch (error) {
      delete session.automationPlan;
      return json({ error: safeMessage(error) }, error instanceof RuntimeError ? error.status : 502);
    } finally { release(); }
  }
  const approval = approvalSchema.safeParse(payload);
  if (!approval.success) return reject('Approve a previewId only; take a fresh preview to change content or selection.', 400);
  const plan = session.automationPlan;
  if (!plan || plan.id !== approval.data.previewId || plan.potionId !== id || plan.expiresAt <= Date.now()) return reject('Take a fresh preview for this potion before approving the brew.', 409);
  const release = claimBrew(session);
  if (!release) return reject('The brew station is busy. Try again shortly.', 429);
  // Atomic same-session/potion one-use consumption before the first provider await.
  delete session.automationPlan;
  delete session.brewPlan;
  const created: Resource[] = [];
  const skipped: Resource[] = [];
  const finish = (error?: unknown) => renew(request, session, assertActive, {
    issueCount: plan.items.length, createdCount: created.length, skippedCount: skipped.length,
    created, skipped, destination: plan.destination,
    ...(error ? { error: safeMessage(error), partial: created.length > 0 } : {}),
  }, error ? (error instanceof RuntimeError ? error.status : 502) : 200);
  try {
    assertActive();
    await verifyAutomationResources(id, plan.selection, tokens, assertActive);
    assertActive();
    // Verify ALL reviewed Skips before any writes, then recheck as each is counted.
    // A lost match is not approval to replace it, even if a Create precedes it.
    for (const item of plan.items.filter((item) => item.action === 'skip')) {
      const match = await findAutomationMatch(id, plan.selection, item, tokens, assertActive);
      assertActive();
      if (!match) throw new RuntimeError('A previously matched item is no longer present. Take a fresh preview and approve the changed list before any replacement writes.');
    }
    for (const item of plan.items) {
      assertActive();
      const match = await findAutomationMatch(id, plan.selection, item, tokens, assertActive);
      assertActive();
      if (match) { skipped.push(match); continue; }
      if (item.action === 'skip') throw new RuntimeError('A previously matched item disappeared. Take a fresh preview before creating a replacement.');
      let duplicate = false;
      const resource = await createAutomationItem(id, plan.selection, item, tokens, assertActive, { onDuplicate: () => { duplicate = true; } });
      // Only confirmed returned resources count; failures can have uncertain writes.
      (duplicate ? skipped : created).push(resource);
      assertActive();
    }
    return finish();
  } catch (error) { return finish(error); }
  finally { release(); }
}