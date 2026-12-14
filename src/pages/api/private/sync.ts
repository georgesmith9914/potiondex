import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getPrivateSession, renewPrivateSession, secureCookiePart } from '../../../utils/private-session';
import { isPrivateMutation, privateJson } from '../../../utils/private-http';
import { verifyNotionDestination } from '../../../utils/private-notion';
import { BrewReviewChangedError, alreadyImported, assertBrewSession, claimBrew, createIssuePage } from '../../../utils/private-linear-notion';
import type { NotionPageReference } from '../../../utils/private-plan';

export const POST: APIRoute = async ({ request }) => {
  if (!isPrivateMutation(request)) return privateJson({ error: 'Untrusted request origin.' }, 403);
  const session = getPrivateSession(request);
  const linearToken = session?.providers.linear;
  const notionToken = session?.providers.notion;
  if (!session || !linearToken || !notionToken) {
    return new Response(JSON.stringify({
      error: 'Both services must be connected first',
      missing: [!linearToken ? 'linear' : null, !notionToken ? 'notion' : null].filter(Boolean),
    }), { status: 401, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }

  const parentPageId = session.notionDestination?.id;
  if (!parentPageId) return privateJson({ error: 'Choose your Notion destination first.' }, 400);
  if (session.running) return privateJson({ error: 'A sync is already running for this session.' }, 409);
  const confirmed = z.object({ destinationId: z.string(), previewId: z.string().optional() }).strict().safeParse(await request.json().catch(() => null));
  if (!confirmed.success || confirmed.data.destinationId !== parentPageId) {
    return privateJson({ error: 'Confirm your selected destination before running.' }, 400);
  }
  // Claim synchronously after request parsing; another request may have won the race.
  if (getPrivateSession(request) !== session || session.notionDestination?.id !== parentPageId || session.providers.notion !== notionToken || session.providers.linear !== linearToken) {
    return privateJson({ error: 'Session changed. Refresh and approve your destination again.' }, 409);
  }
  if (session.running) return privateJson({ error: 'A sync is already running for this session.' }, 409);
  const plan = session.brewPlan;
  if (!plan || plan.id !== confirmed.data.previewId || plan.destination.id !== parentPageId || plan.expiresAt <= Date.now()) {
    return privateJson({ error: 'Take a fresh peek into the cauldron before approving this brew.' }, 409);
  }
  const release = claimBrew(session);
  if (!release) return privateJson({ error: 'The brew station is busy. Please try again shortly.' }, 429);
  // Consume the reviewed snapshot once. Never fetch extra issues after approval.
  delete session.brewPlan;

  const issueCount = plan.issues.length;
  let createdCount = 0;
  let skippedCount = 0;
  const created: Array<{ id: string; title: string; url: string; notionPageId: string }> = [];
  const skipped: Array<{ id: string; identifier: string; page: NotionPageReference }> = [];
  const finish = (error?: string) => {
    const connectionsRetained = renewPrivateSession(session);
    const response = privateJson({
      ...(error ? { error: `${error} ${connectionsRetained ? 'Your connections are still available. Take a fresh preview before trying again.' : 'Your session has ended. Reconnect before taking a fresh preview.'}`, partial: createdCount > 0 } : {}),
      issueCount, createdCount, skippedCount, created, skipped, destination: plan!.destination,
      connectionsRetained, sessionExpiresAt: connectionsRetained ? session.expiresAt : null,
    }, error ? 502 : 200);
    if (connectionsRetained) {
      const maxAge = Math.max(0, Math.ceil((session.expiresAt - Date.now()) / 1000));
      const base = process.env.OAUTH_REDIRECT_BASE ?? new URL(request.url).origin;
      response.headers.append('Set-Cookie', `pd_private_session=${session.id}; Path=/api/private; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secureCookiePart(base)}`);
    }
    return response;
  };

  try {
    await verifyNotionDestination(notionToken, parentPageId);
    // Check all reviewed Skips before the first write, then again at execution.
    for (const issue of plan.issues) {
      if (issue.action !== 'skip') continue;
      assertBrewSession(request, session);
      if (!await alreadyImported(notionToken, parentPageId, issue, () => assertBrewSession(request, session))) {
        throw new BrewReviewChangedError();
      }
    }
    for (const issue of plan.issues) {
      assertBrewSession(request, session);
      const title = `[${issue.identifier}] ${issue.title}`;
      const duplicate = await alreadyImported(notionToken, parentPageId, issue, () => assertBrewSession(request, session));
      if (duplicate) {
        skippedCount += 1;
        skipped.push({ id: issue.id, identifier: issue.identifier, page: duplicate });
        continue;
      }
      // A previewed Skip is not permission to create a replacement if its match disappeared.
      if (issue.action === 'skip') throw new BrewReviewChangedError();

      assertBrewSession(request, session);
      const page = await createIssuePage(notionToken, parentPageId, issue);
      created.push({ id: issue.id, title, url: page.url, notionPageId: page.id });
      createdCount += 1;
    }
  } catch (error) {
    const message = error instanceof BrewReviewChangedError ? error.message : 'Your brew stopped before it finished. Check Notion before taking a fresh peek. Nothing was rolled back.';
    return finish(message);
  } finally {
    release();
  }

  return finish();
};
