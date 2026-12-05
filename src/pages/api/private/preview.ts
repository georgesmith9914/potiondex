import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getPrivateSession } from '../../../utils/private-session';
import { isPrivateMutation, privateJson } from '../../../utils/private-http';
import { alreadyImported, assertBrewSession, claimBrew, recentLinearIssues } from '../../../utils/private-linear-notion';
import { verifyNotionDestination } from '../../../utils/private-notion';
import type { BrewPlan } from '../../../utils/private-plan';

export const POST: APIRoute = async ({ request }) => {
  if (!isPrivateMutation(request)) return privateJson({ error: 'Untrusted request origin.' }, 403);
  const session = getPrivateSession(request);
  if (!session?.providers.linear || !session.providers.notion) return privateJson({ error: 'Gather both ingredients first: connect Linear and Notion.' }, 401);
  let destinationId: string;
  try { destinationId = z.object({ destinationId: z.string() }).strict().parse(await request.json()).destinationId; }
  catch { return privateJson({ error: 'Choose a home for your issues before taking a peek.' }, 400); }
  if (getPrivateSession(request) !== session || !session.notionDestination || destinationId !== session.notionDestination.id) return privateJson({ error: 'Your destination changed. Choose it again before taking a peek.' }, 409);
  const release = claimBrew(session);
  if (!release) return privateJson({ error: 'The cauldron is busy. Give it a moment, then try again.' }, session.running ? 409 : 429);
  delete session.brewPlan;
  try {
    const destination = await verifyNotionDestination(session.providers.notion, destinationId);
    assertBrewSession(request, session);
    const issues = await recentLinearIssues(session.providers.linear);
    const plan: BrewPlan = { id: crypto.randomUUID(), destination, expiresAt: Math.min(session.expiresAt, Date.now() + 5 * 60_000), issues: [] };
    for (const issue of issues) {
      const duplicate = await alreadyImported(session.providers.notion, destinationId, issue, () => assertBrewSession(request, session));
      plan.issues.push({ ...issue, action: duplicate ? 'skip' : 'create', ...(duplicate ? { existingPage: duplicate } : {}) });
    }
    assertBrewSession(request, session);
    session.brewPlan = plan;
    return privateJson({ plan });
  } catch {
    return privateJson({ error: 'This brew needs a little attention. Check both connections and the pages shared with Notion, then peek again. No pages were created.' }, 502);
  } finally { release(); }
};