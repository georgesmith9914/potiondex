# PotionDex

PotionDex is a cozy, open-source daily-habit platform for discovering, remixing, and equipping AI workflows called **Potions**.

## What it includes

- Daily Potion spotlight and ritual filters
- Local Potion Belt and brewing streaks
- Weather and public-data previews
- Curated Pantry MCP allowlist
- Remixable prompts and folder-based `SKILL.md` playbooks
- VS Code, Claude Desktop, and Cursor setup packages
- GitHub Pull Request publishing for community submissions
- Coolify-ready standalone Astro deployment

## Development

```sh
npm install
npm run dev
npm run build
npm start
```

The app listens on `0.0.0.0:4321` in production.

## Environment

Copy [.env.example](.env.example). Community PR publishing uses these server credentials (independent of hosted user OAuth):

- `GITHUB_TOKEN`
- `GITHUB_REPO_OWNER`
- `GITHUB_REPO_NAME`

Native-client Potions run in the user's own client. The optional hosted private prototype temporarily holds provider access tokens in server RAM to make provider API calls; it does not persist tokens or store conversations. This is a separate, opt-in execution boundary.

### Loose Ends → Little Wins — hosted brewing desk

The Linear → Notion Potion keeps its stable ID `linear-notion-inbox` and opens at `/private/linear-notion`. Its warm three-step ritual is **gather ingredients → pick a home → peek before you pour**. The private prototype uses short-lived server-memory OAuth sessions. It does not persist user access or refresh tokens.

Configure these Coolify environment variables after registering PotionDex OAuth applications:

- `OAUTH_REDIRECT_BASE=https://potiondex.com`
- `LINEAR_CLIENT_ID`
- `LINEAR_CLIENT_SECRET`
- `NOTION_CLIENT_ID`
- `NOTION_CLIENT_SECRET`

These are **PotionDex-owned application credentials**, not credentials for an individual user. End users do not register OAuth applications or supply environment variables. There is no global Notion destination setting.

For unrelated users/workspaces, use a **public Notion integration**, with read/insert-content capabilities, and a Linear OAuth application distributed for external users with read access. Complete any provider-required production review, consent configuration, and quota planning; an operator-only development integration is not a multi-user rollout.

The redirect URI for a provider app must be:

- Linear: `https://potiondex.com/api/private/oauth/callback?provider=linear`
- Notion: `https://potiondex.com/api/private/oauth/callback?provider=notion`

Keep these exact URIs registered: token exchange uses the same URI sent when authorization started. If the provider returns only `code` and `state` and drops the `provider` query parameter, the callback resolves the provider from the current browser session's unexpired server-held OAuth state. The matching state cookie and one-use state are still required; an explicitly conflicting provider is rejected. No credential changes are needed for this compatibility fix.

If a callback fails, start a fresh connection from the brewing desk instead of refreshing or sharing the callback URL. Authorization codes and state values are sensitive and short-lived. A missing-code/state error names only the absent fields; an expired or mismatched state requires reconnecting in the same browser without a server restart. Multiple replicas still require sticky routing.

The brewing desk shows an actionable OAuth failure and a safe diagnostic reference rather than a generic ingredient banner. For example, `notion/invalid_client/HTTP-401` means the operator should verify the matching OAuth client ID/secret in Coolify (not an internal Notion token); `notion/invalid_grant/HTTP-400` means a rejected code, which may be expired, reused, or tied to a different redirect URI. Only allowlisted protocol error codes and HTTP status are exposed—never raw provider response bodies or error descriptions. A failed Notion connection does not clear an existing Linear connection. Share only the diagnostic reference when reporting a failure.

Restart the application after changing provider credentials. Set `OAUTH_REDIRECT_BASE` at **build and runtime** if deploying to a domain other than potiondex.com: Astro's trusted-host allowlist is built from it, while OAuth and mutation checks read it at runtime. Keep Coolify's original Host / forwarded host and HTTPS protocol headers intact. CSRF protection remains enabled. Sessions last 20 minutes from connection or the last completed brew attempt, and are cleared on disconnect, expiry, or server restart. Brewing renews a still-live session and its opaque cookie; it never revives an expired or disconnected session.

Each user follows this flow:

1. Connect their own Linear account and Notion workspace through the providers' authorization screens.
2. Share the intended Notion pages with the integration during authorization.
3. Search/select their own destination page in PotionDex. The server verifies access with **that session's** Notion token, stores the selection only in that session, and rechecks access before execution.
4. Take a read-only peek. The server reads up to ten recent Linear issues and checks imports in the selected destination. The preview shows each identifier, title, status, and Create/Skip outcome, with a direct Notion link for every matched import. Previewing never creates a page.
5. Review the exact list and named destination, check the approval box, and brew once. The server consumes a session-owned, destination-bound snapshot valid for at most five minutes. It never fetches extra issues after approval. Reconnection, destination changes, a new preview, or expiry invalidates the old approval; duplicates are checked again before writes.
6. See actual created/skipped counts. Only approved new issues become child pages; Linear and existing Notion pages are never edited. On failure, counts describe confirmed writes, not a rollback—check Notion before retrying.
7. Connections and the chosen destination remain available after success, empty batches, or failed brew attempts while the session is still live. Each attempt consumes its preview; take a fresh preview and explicitly approve before another brew, including retries after partial failures. Preview failures retain connections but discard the previous preview. Disconnect, expiry, or server restart discards session tokens, destination, and preview. Clearing a session does not revoke the provider's integration grant. A request already in flight may finish after clearing, but cannot recreate or renew that cleared session. Tokens are never persisted to disk or browser storage.

Private issue content is displayed only in the current page and temporarily held in server RAM; it is not sent to analytics or browser storage. Pinning the Potion stores only its public ID in the existing local Potion Belt. Native exports share the Potion persona, starter, and review-first Skill instructions; the hosted adapter implements this particular workflow rather than interpreting those files.

Duplicate checks search by issue identifier, then re-read each candidate to verify it is an active direct child of the selected destination. Only an active paragraph exactly equal to `PotionDex Linear ID: <stable issue ID>` counts as a match; similar titles alone do not. Archived, trashed, or moved pages are excluded. Failed page verification and malformed/incomplete search responses stop the operation instead of claiming an unverified match. Keep issue identifiers in imported titles and the marker paragraph intact within the first 100 blocks. Older prototype pages without these markers will not be recognized automatically.

Every Skip is rechecked when brewing. If a previewed match disappears, the operation stops and requires a fresh preview and approval—not a surprise replacement page. Results include direct links to the selected destination, confirmed created pages, and matched skipped pages, including confirmed evidence on partial failures. These private references live only in session RAM and the current page DOM; clearing the desk or navigating away clears the rendered evidence. Independent sessions targeting the same page can still race; this is not an exactly-once importer.

#### Capacity and deployment boundaries

- The prototype has isolated opaque-cookie sessions, origin checks on mutations, a 10,000-live-session ceiling, bounded OAuth state, and at most 20 active preview/execution operations per process, shared across both routes. These are safety limits, **not evidence of tested thousand-user throughput**. Apply ingress rate limits to connection, page-search, preview, and run routes and monitor provider quotas before public rollout.
- RAM state is **process-local**: deploy one Node instance, or route each session consistently to its owning instance. Replicas without sticky routing will lose connections. Restarts require users to reconnect. Sticky routing does not provide failover.
- A horizontally scaled production runtime needs an explicitly designed ephemeral session service (no disk persistence/backups, short TTLs, protected network), distributed execution locks, provider-aware queues/rate limits, and load testing. Do not silently introduce permanent credential storage to achieve scale.
- This preview is a deterministic Linear/Notion API adapter, not an interpreter for arbitrary MCP configurations or Skill instructions, and it does not run persistent background automations.

Run `npm test` for mocked-provider isolation/security regressions, `npm run build` for the production build, then `npm run test:browser` for Chromium interactions against that fresh build. The browser test uses a separate temporary server and per-context provider mocks; it does not authorize or modify real accounts. Live provider OAuth and write permissions still require testing with registered applications and real accounts before release.

### Five everyday-work hosted Potions

The homepage’s **Everyday work** shelf links to the native Equip card and an optional hosted brewing desk for each Potion. Hosted desks are deterministic REST API adapters: **no AI/LLM calls, inferred tasks, invented recipients, automatic sends, background schedules, or arbitrary MCP/Skill execution**. Native Potions instead run in the user's own AI client; that client may use its own LLM. These are separate execution boundaries.

| Potion / desk | Read-only preview and approved output |
| --- | --- |
| Chatter → Checklists — `/private/brew/slack-linear-intake` | Latest ten human Slack messages on the selected **UTC day**, excluding bots/system messages; original text becomes reviewed issues in the chosen Linear team. No AI prioritization or task inference. |
| Ship Happens — `/private/brew/github-slack-digest` | Merged PRs and published releases on the selected **UTC day** in the chosen GitHub repository; one factual digest posted to the chosen channel **as the authorized Slack user**. |
| Tomorrow, Tamed — `/private/brew/calendar-notion-prep` | Selected calendar events on the chosen **UTC day** (tomorrow by default); one Notion child prep page containing supplied agendas and blank questions, not invented summaries. |
| Inbox → Little Wins — `/private/brew/gmail-notion-inbox` | Latest ten messages from the chosen Gmail label, **not a date filter**, using headers and provided snippets. Reviewed Notion child pages, not inferred tasks. No date picker; stable Gmail import markers omit the brew date. |
| Follow-Up Garden — `/private/brew/hubspot-gmail-followup` | Up to ten due/overdue deals in the chosen pipeline, due by the chosen UTC date; exact text and actual associated contact email addresses appear in preview. Missing or ambiguous contacts stop safely—never invent or guess a recipient. Creates **Gmail drafts only, never sends**. |

Daily windows are UTC, not the user's local calendar day. This is a deliberately bounded slice, not an exhaustive workspace export. Check the preview rather than assuming everything was included.

#### Operator OAuth setup (Coolify)

Publicly visible cards do **not** mean the hosted flows are ready. Each operator must register the provider applications, enable required APIs/capabilities, configure production consent/distribution, set matching credentials, redeploy, and have each user authorize the required scopes/resources. A connection made for a different Potion may need reconnecting for its additional scopes. Never substitute one global user's token or destination.

Keep `OAUTH_REDIRECT_BASE` at the exact public HTTPS origin (for example `https://potiondex.com`), at **build and runtime**. All callbacks must remain within that origin. Register these **exact** redirect URIs, including the provider query parameter:

| Provider | Environment credentials | Registered callback example |
| --- | --- | --- |
| Slack | `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=slack` |
| GitHub | `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=github` |
| Google Calendar | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=calendar` |
| Gmail | **Same Google application and credentials** | `https://potiondex.com/api/private/oauth/callback?provider=gmail` |
| HubSpot | `HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=hubspot` |
| Linear | `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=linear` |
| Notion | `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=notion` |

`GITHUB_TOKEN` is **only for publishing community Pull Requests**, not hosted GitHub user authorization. Register a GitHub OAuth application for the latter. Never put client secrets, user access tokens, or refresh tokens in public/browser environment variables or exported native files.

Provider setup and permission truth:

- **Slack:** register a PotionDex OAuth app using **user OAuth scopes, not bot scopes/tokens**. Both flows require `channels:read`, `groups:read`, `channels:history`, and `groups:history`; intake also requires `users:read`, and the digest also requires `chat:write`. History access is required for duplicate verification even for the posting flow. Authorize as a user with access to the selected channels and satisfy workspace installation/admin policies. The hosted REST app is independent of Slack's native MCP published/internal fixed-app access requirements.
- **GitHub:** classic OAuth requests `repo` for repository/PR/release reads. **This grant also permits repository writes**, although PotionDex's hosted adapter only reads GitHub. Tool scoping and approval do not make the underlying grant read-only. Check organization restrictions and any required authorization.
- **Google:** use a web OAuth client with **both Calendar and Gmail callback URIs registered**. Enable **Google Calendar API and Gmail API** in the same project. Configure the OAuth consent screen, audience and authorized domains; while in testing, explicitly add permitted test users. Calendar requests `https://www.googleapis.com/auth/calendar.readonly`; inbox requests `https://www.googleapis.com/auth/gmail.readonly`; follow-up drafts also request `https://www.googleapis.com/auth/gmail.compose`. Gmail includes restricted scopes: assess Google's current verification/security-assessment requirements and any applicable exemptions before public distribution. Testing mode/test users are not a production verification claim. **Compose permits sending at the provider level**, even though PotionDex only creates reviewed drafts and never invokes send.
- **HubSpot:** register a distributable OAuth application with `crm.objects.deals.read` and `crm.objects.contacts.read`, and ensure the user's account exposes the intended pipelines/deals/contact associations. This hosted adapter does not modify CRM records. Missing or ambiguous associated addresses require correction at the source, not an AI guess.
- **Linear / Notion:** intake needs Linear `read` and `write` (the write grant is broader than creating issues); the existing Linear→Notion desk needs read only. Notion uses a public integration with read/insert-content capabilities and pages explicitly shared by the user. Keep the earlier public integration setup and callback troubleshooting guidance.

Native Equip is **not universally one-click sign-in**. Google stdio MCP requires `uvx` installed on the user's machine and user-owned Google OAuth setup as described in the downloaded guide. Slack and HubSpot native MCP require their fixed-app sign-ins/access and compatible client OAuth/transport support; URL-only configuration does not guarantee this. Slack's published/internal MCP app requirements remain distinct from the operator-owned hosted REST OAuth app. Review each client's WORKFLOW guide and provider prerequisites before promising compatibility. Hosted operator credentials must not be copied to native clients.

#### Approval, duplicate checks and ephemeral sessions

1. Connect both providers in the same browser session, choose authorized source/destination resources, and take a **read-only** preview. Resource selectors accept authorized choices rather than arbitrary URLs or pasted private data.
2. Review the exact proposed bodies, destination, recipients (for drafts), and Create/Skip evidence. Approve a server-owned, session/potion/selection-bound UUID snapshot valid for **at most five minutes**, further shortened by session/provider expiry. Run accepts **only `previewId`**, not client-provided write content. Changing source, destination or date, reconnecting, refreshing resources, replacing the preview, or expiry requires a new preview and consent.
3. Run consumes the snapshot once; it does not fetch extra source items after approval. Stable import markers, not similar titles alone, identify duplicates. Every reviewed Skip is reverified before writes; a disappeared match requires fresh approval, never a surprise replacement. Duplicate checks stop at strict **100-record verification bounds** when evidence is incomplete; narrow the selection instead of assuming no match.
4. Results show confirmed created/skipped counts and safe direct destination/item links, including partial failures. A failed write may have completed without confirmation; **no rollback, automatic retry, exactly-once guarantee, or cross-session race exclusion** is promised. Inspect the destination before retrying with a fresh approved snapshot. An already in-flight write can finish after disconnect, but its late response cannot repopulate cleared page content or renew the cleared session.
5. Both connections and selected resources stay ready after successful, empty, duplicate-only, or failed run attempts while the session remains live. Attempts renew the **20-minute** RAM session, not an expired provider access token. Provider token expiry can end readiness sooner; **refresh tokens are not stored or used**. Disconnect, session expiry, and process restart discard access. Clearing PotionDex does not revoke the provider's grant or undo writes.

Private previews, resources, recipients, and evidence live only in isolated server RAM/current-page DOM. They are not persisted to browser storage or sent to analytics. Navigation/pagehide clears rendered private evidence. The optional public Potion Belt is separate; without pinning, these desk tests require **zero localStorage and sessionStorage entries**.

The existing deployment boundaries also apply here: one Node process or sticky routing to the owning process, no restart/failover session persistence, and a **shared limit of 20 active resource/preview/run operations across the legacy and five new desks**. The session ceiling and bounds are safety limits, not load-test results. Apply ingress limits, monitor provider quotas, keep trusted-host/HTTPS forwarding and CSRF checks intact, and plan an explicitly ephemeral distributed design before scaling.

#### Regression checks and release evidence

Run `npm test`, then `npm run build`, then `npm run test:browser` (legacy desk followed by the five-flow suite). `npm run test:automation-browser` runs just the new suite against an **already fresh build**. Playwright Chromium must be installed locally first (Playwright's browser installer is separate from npm dependencies).

[tests/automation-runtime.browser.mjs](tests/automation-runtime.browser.mjs) starts an isolated built Node server on a free loopback port, clears inherited provider credentials, and blocks external browser traffic. Actual disconnected routes/headers/guards and shelf/native links are tested against that server. Authorized browser scenarios use **per-context mocked application API responses**, checking exact request bodies, isolation, read-only preview/consent, expiration with a controlled browser clock, repeat sessions, duplicate evidence, literal script-like text, safe links, recipients/draft-only UI, partial counts, delayed-response disconnect cleanup, pagehide, storage and mobile overflow.

These tests **do not verify authenticated live-provider OAuth, real provider response contracts, grants, deliveries, or writes**. Before release, separately validate registered applications, exact callbacks, granted scopes, consent/review status, and real preview/write/duplicate behavior using controlled test accounts. Passing mocked tests or a build is not evidence that a production provider integration is ready.

## Data

- Pantry: `src/data/pantry.json`
- Potions: `src/data/potions/*.json`
- Zod collections: `src/content/config.ts`

## License

MIT. See `LICENSE`.

## Support

PotionDex is free and open source. You can help keep the project, verified Pantry, and community reviews growing:

- [GitHub Sponsors](https://github.com/sponsors/georgesmith9914)
- [Support on Ko-fi](https://ko-fi.com/M1P22BJ8BB)

Community Potions can include an optional `tip_url` for their creator. Platforms such as Ko-fi or a personal funding page can be used once their public URL is provided.
