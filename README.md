# PotionDex

PotionDex is a cozy, open-source daily-habit platform for discovering, remixing, and equipping AI workflows called **Potions**.

## What it includes

- Daily live-data Potion spotlight, goal/app search, and ritual filters
- Local five-Potion Belt with quick launch and honest prompt-copy days (not completed-brew streaks)
- Weather and public-data previews
- Curated Pantry MCP allowlist
- Remixable prompts and folder-based `SKILL.md` playbooks
- VS Code, Claude Desktop, and Cursor setup packages
- GitHub Pull Request publishing for community submissions
- Coolify-ready standalone Astro deployment

**Release gate (2026-12-14):** repository tests are not public-launch approval. The
review-branch migration uses Astro **7.5.1**, Node adapter **11.2.0**, Zod **4.6.7**
and Vite **8.4.3**. A fresh installed audit reports **5 moderate entries, no
critical/high/low entries**, not a clean audit or exploit assessment. Residual
SVG-tooling advisories require review and an explicit release decision; see the
[dependency security gate](docs/DEPENDENCY_SECURITY.md). No Docker build, Coolify
deployment or live-provider acceptance has been completed for this migration.

## Development

Install **Node.js 22.23.4 or newer before installing dependencies**. The minimum
is declared in [package.json](package.json), pinned in [.nvmrc](.nvmrc), and both
[Dockerfile](Dockerfile) stages use `node:22.23.4-alpine`. On a clean checkout:

```sh
npm ci
npm run dev
npm run build
npm run typecheck
npm start
```

The app listens on `0.0.0.0:4321` in production.

Local migration validation used isolated Node **22.23.4** / npm **11.6.2** via
`npx --yes --package=node@22.23.4 --package=npm@11.6.2 --call "npm ..."`;
the system Node **22.19** was left untouched and is below the supported minimum.
Typecheck, **732 tests across 13 files**, production build and all three browser
suites passed. These are local results, not container or deployment acceptance.

## Before connecting work accounts

- [Privacy & data handling](https://potiondex.com/privacy): hosted RAM sessions versus native-client retention, analytics, local data and clearing access.
- [Terms & pilot limitations](https://potiondex.com/terms): review-first writes, uncertain/partial outcomes, provider grants and the MIT/service distinction.
- [Help & support](https://potiondex.com/support): safe troubleshooting and public, non-sensitive issue reports only.
- [Source-verified data-handling notes](docs/DATA_HANDLING.md) and [operator live acceptance checklist](docs/PILOT_CHECKLIST.md).

Self-hosters serve the same information routes at `/privacy`, `/terms` and `/support` on their own origin. These pages describe the reviewed source, not a lawyer-approved policy, verified hosting-log retention, provider approval or completed live acceptance. Review disclosures and actual infrastructure before inviting external users. No dedicated private security-reporting facility is verified here; never put secrets or private evidence in public GitHub issues.

## Environment

Copy [.env.example](.env.example). Community PR publishing uses these server credentials (independent of hosted user OAuth):

- `GITHUB_TOKEN`
- `GITHUB_REPO_OWNER`
- `GITHUB_REPO_NAME`

Publishing and hosted OAuth read operator credentials from **`process.env` at request time**. Keep secrets in the server's runtime configuration, never Docker build arguments or `PUBLIC_` variables. Publishing is optional and is not required for hosted OAuth. Submissions become proposed public GitHub content; do not submit private data. The streaming JSON body limit is **128 KiB**, including absent or deceptive Content-Length headers (overflow: 413; malformed JSON: 400). Its basic in-process limit is five attempts per client address per minute, with stale-key eviction and a **1,024-key cap**; new addresses receive 429 when full. This is not a complete abuse-prevention system. GitHub failures return a safe uncertain-outcome message rather than raw provider errors; check the repository before retrying because a branch or PR may already exist.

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

All reviewed Skips are preflighted before the first write, then rechecked during execution. If a previewed match disappears, the operation stops and requires a fresh preview and approval—not a surprise replacement page. A regression covers an earlier Create followed by a stale Skip with no writes. Results include direct links to the selected destination, confirmed created pages, and matched skipped pages, including confirmed evidence on partial failures. These private references live only in session RAM and the current page DOM; clearing the desk or navigating away clears the rendered evidence. Independent sessions targeting the same page can still race; this is not an exactly-once importer.

#### Capacity and deployment boundaries

- The prototype has isolated opaque-cookie sessions, origin checks on mutations, a 10,000-live-session ceiling, bounded OAuth state, and at most 20 active preview/execution operations per process, shared across both routes. These are safety limits, **not evidence of tested thousand-user throughput**. Apply ingress rate limits to connection, page-search, preview, and run routes and monitor provider quotas before public rollout.
- RAM state is **process-local**: deploy one Node instance, or route each session consistently to its owning instance. Replicas without sticky routing will lose connections. Restarts require users to reconnect. Sticky routing does not provide failover.
- A horizontally scaled production runtime needs an explicitly designed ephemeral session service (no disk persistence/backups, short TTLs, protected network), distributed execution locks, provider-aware queues/rate limits, and load testing. Do not silently introduce permanent credential storage to achieve scale.
- This preview is a deterministic Linear/Notion API adapter, not an interpreter for arbitrary MCP configurations or Skill instructions, and it does not run persistent background automations.

Run `npm test` for mocked-provider isolation/security regressions, `npm run build` for the production build, then `npm run test:browser` for Chromium interactions against that fresh build. The browser test uses a separate temporary server and per-context provider mocks; it does not authorize or modify real accounts. Live provider OAuth and write permissions still require testing with registered applications and real accounts before release.

### Ten everyday-work hosted Potions, plus legacy Linear → Notion

The generic catalog contains **ten** hosted Potions below; **Loose Ends → Little Wins** (`linear-notion-inbox`, `/private/linear-notion`) remains a separate eleventh, legacy desk described above. Each generic Potion has a native Equip card and an optional hosted brewing desk. Hosted desks are deterministic provider API adapters (REST/GraphQL): **no AI/LLM calls, inferred tasks, invented recipients, automatic sends, background schedules, or arbitrary MCP/Skill execution**. Native Potions instead run in the user's own AI client; that client may use its own LLM. These are separate execution boundaries. Public cards and exported Skills are not proof of configured hosted OAuth or compatible native tools.

| Potion / desk | Read-only preview and approved output |
| --- | --- |
| Chatter → Checklists — `/private/brew/slack-linear-intake` | Latest ten human Slack messages on the selected **UTC day**, excluding bots/system messages; original text becomes reviewed issues in the chosen Linear team. No AI prioritization or task inference. |
| Ship Happens — `/private/brew/github-slack-digest` | Merged PRs and published releases on the selected **UTC day** in the chosen GitHub repository; one factual digest posted to the chosen channel **as the authorized Slack user**. |
| Tomorrow, Tamed — `/private/brew/calendar-notion-prep` | Selected calendar events on the chosen **UTC day** (tomorrow by default); one Notion child prep page containing supplied agendas and blank questions, not invented summaries. |
| Inbox → Little Wins — `/private/brew/gmail-notion-inbox` | Latest ten messages from the chosen Gmail label, **not a date filter**, using headers and provided snippets. Reviewed Notion child pages, not inferred tasks. No date picker; stable Gmail import markers omit the brew date. |
| Follow-Up Garden — `/private/brew/hubspot-gmail-followup` | Up to ten due/overdue deals in the chosen pipeline, due by the chosen UTC date; exact text and actual associated contact email addresses appear in preview. Missing or ambiguous contacts stop safely—never invent or guess a recipient. Creates **Gmail drafts only, never sends**. |
| Starred → Started — `/private/brew/gmail-linear-tasks` | Latest ten messages in **STARRED or an actual user-defined Gmail label**, with no date filter; literal reviewed subjects and factual metadata become new issues in the selected Linear team. |
| Starred → Started · Asana — `/private/brew/gmail-asana-tasks` | The same bounded Gmail snapshot becomes new tasks with exact reviewed names/notes in the selected authorized **workspace / team / project**. No inferred assignments or deadlines. |
| Starred → Started · monday — `/private/brew/gmail-monday-items` | The same bounded Gmail snapshot becomes new top-level items in the selected editable **account / workspace / board / group / existing long-text column**. Full reviewed body and duplicate marker are written atomically, not as a later update. |
| Chatter → Checklists · Asana — `/private/brew/slack-asana-intake` | Latest ten verified human channel messages on the selected **UTC day**; literal normalized message titles and full verbatim text become reviewed tasks in the exact workspace/team/project. Slack stays unchanged. |
| Chatter → Checklists · monday — `/private/brew/slack-monday-intake` | The same bounded channel snapshot becomes reviewed top-level items in the exact editable account/workspace/board/group/long-text column. Complete text and marker must fit 2,000 characters and are created together, never shortened into guessed tasks. |

Where a date is offered, daily windows are UTC, not the user's local calendar day. Gmail→Notion and all three Gmail→task variants have **no date picker or date filter**. This is a deliberately bounded slice, not an exhaustive workspace export. Check the preview rather than assuming everything was included.

**Slack→Asana/monday identity:** titles are the first 180 characters of the literal
message with whitespace normalized, with the full source text retained verbatim
in the reviewed body. No assignment, urgency or deadlines are inferred. monday
appends ` [Slack <channel>:<timestamp>]` to the item name. Both variants require an
exact `PotionDex <potion-id>: <channel>:<timestamp>` body-marker line; title suffixes
alone never establish a duplicate. Markers do not depend on the selected date.
The same Asana/monday destination verification and completeness limits below
apply. These are channel snapshots, not individual-message picking or thread exports.

#### Three Gmail → task variants: factual mail, not inferred work

Linear, Asana and monday accept only the actual `STARRED` system label or a user-defined label returned for that Gmail account—not INBOX, other system labels, arbitrary searches or a whole-mail export. Each preview reads at most the **latest ten messages** in the selected label and verifies label membership in each message's metadata at read time. It does not fetch more pages, bodies, threads or attachments. Gmail stays unchanged: no marking read, archiving, relabeling, replies or sends.

Each new issue/task/item uses the whitespace-normalized literal Subject, limited to its first **200 characters**, with a disclosed `(not supplied)` fallback for missing/blank subjects. Preview discloses truncation/fallbacks and retains the full normalized Subject, headers, received timestamp, source link and provided snippet in the reviewed body. No inferred urgency, priorities, assignees, dates, deadlines or commitments. monday appends ` [Gmail <message ID>]` to the item name. Names or that suffix alone are not duplicate evidence: a complete exact `PotionDex <potion-id>: <GmailID>` body-marker line is required, independent of date and label, scoped to the destination and variant.

**Asana hosted bounds:** destination identity is `workspace:team:project` (team `0` only for an explicitly null team). The adapter verifies the active project's exact workspace/team before writes, and creates name, notes and project membership together. Discovery requires complete results within 100 workspaces and **100 projects total across them**. Duplicate verification enumerates the selected project's tasks, including completed tasks, within **100 records**, then reads every task's notes/workspace/project membership before accepting any match. Further pagination or inaccessible/moved records stops the operation—even if an early duplicate matched. This does not rely on Premium workspace search. No existing-task edits, comments, assignment, due dates or subtasks are requested by this flow.

**monday hosted bounds:** destination identity is `account:workspace:board:group:column` (workspace `0` only for an explicitly null workspace). Only active boards with explicit **edit** access, active groups and an existing unarchived API `long_text` column qualify; readable/owned/public does not imply editable. Discovery is bounded to 100 boards and 100 selectable tuples; duplicate verification requires a complete board item scan within 100 records before accepting an active match in the exact group/column. A remaining cursor, unreadable content or changed account/schema stops the operation. The adapter pins API version `2026-10`. It creates the exact name and full reviewed long-text body **including marker in one `create_item` operation**—never create-then-patch, an update, a default group or a newly created column. The supported **2,000-character limit covers the entire body including marker/newlines**. Oversized content stops before writes, without truncation, summarization or marker removal; the subject-title limit is separate. Atomic per-item creation does not make the batch transactional or exactly-once.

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
| Asana | `ASANA_CLIENT_ID`, `ASANA_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=asana` |
| monday | `MONDAY_CLIENT_ID`, `MONDAY_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=monday` |

`GITHUB_TOKEN` is **only for publishing community Pull Requests**, not hosted GitHub user authorization. Register a GitHub OAuth application for the latter. Never put client secrets, user access tokens, or refresh tokens in public/browser environment variables or exported native files.

Provider setup and permission truth:

- **Slack:** register a PotionDex OAuth app using **user OAuth scopes, not bot scopes/tokens**. Intake and digest require `channels:read`, `groups:read`, `channels:history`, and `groups:history`; all three task-intake variants also require `users:read`, and the digest also requires `chat:write`. Intake never requests posting permission. History access is required for duplicate verification even for the posting flow. Authorize as a user with access to the selected channels and satisfy workspace installation/admin policies. The hosted REST app is independent of Slack's native MCP published/internal fixed-app access requirements.
- **GitHub:** classic OAuth requests `repo` for repository/PR/release reads. **This grant also permits repository writes**, although PotionDex's hosted adapter only reads GitHub. Tool scoping and approval do not make the underlying grant read-only. Check organization restrictions and any required authorization.
- **Google:** use a web OAuth client with **both Calendar and Gmail callback URIs registered**. Enable **Google Calendar API and Gmail API** in the same project. Configure the OAuth consent screen, audience and authorized domains; while in testing, explicitly add permitted test users. Calendar requests `https://www.googleapis.com/auth/calendar.readonly`; inbox requests `https://www.googleapis.com/auth/gmail.readonly`; follow-up drafts also request `https://www.googleapis.com/auth/gmail.compose`. Gmail includes restricted scopes: assess Google's current verification/security-assessment requirements and any applicable exemptions before public distribution. Testing mode/test users are not a production verification claim. **Compose permits sending at the provider level**, even though PotionDex only creates reviewed drafts and never invokes send.
- **HubSpot:** register a distributable OAuth application with `crm.objects.deals.read` and `crm.objects.contacts.read`, and ensure the user's account exposes the intended pipelines/deals/contact associations. This hosted adapter does not modify CRM records. Missing or ambiguous associated addresses require correction at the source, not an AI guess.
- **Linear / Notion:** intake needs Linear `read` and `write` (the write grant is broader than creating issues); the existing Linear→Notion desk needs read only. Notion uses a public integration with read/insert-content capabilities and pages explicitly shared by the user. Keep the earlier public integration setup and callback troubleshooting guidance.
- **Asana:** configure operator-owned REST OAuth credentials with **`workspaces:read`, `teams:read`, `projects:read`, `tasks:read`, `tasks:write`**. The runtime requests all five, uses S256 PKCE, and checks active grant/client/scopes/expiry through Asana token info. `tasks:write` also permits changing existing tasks, although this adapter only creates reviewed tasks. Confirm external distribution and users' actual project access; a readable project is not proof creation will succeed.
- **monday:** configure a new-app **OAuth 2.1 / S256 PKCE** flow, not a personal token: authorization is `https://auth.monday.com/oauth2/authorize`, token exchange is `https://auth.monday.com/oauth_ms/oauth/token`. The callback validates issuer `https://auth.monday.com`, success status, granted scopes and token expiry. Required scopes are **`account:read`, `boards:read`, `boards:write`**; board-write permits broader changes than this adapter's reviewed item creation. Configure provider-required app distribution/install consent and verify external account access, board edit rights, group and long-text column permissions. PKCE verifiers and access tokens remain session-scoped RAM; refresh tokens are discarded, not used.

Native Equip is **not universally one-click sign-in**. Google stdio MCP requires `uvx` installed on the user's machine and user-owned Google OAuth setup as described in the downloaded guide. Slack and HubSpot native MCP require their fixed-app sign-ins/access and compatible client OAuth/transport support; URL-only configuration does not guarantee this. Slack's published/internal MCP app requirements remain distinct from the operator-owned hosted REST OAuth app. Review each client's WORKFLOW guide and provider prerequisites before promising compatibility. Hosted operator credentials must not be copied to native clients.

Native **Asana MCP v2** uses `https://mcp.asana.com/v2/mcp` and a separate workspace-scoped connector; switching workspace needs a separately authorized session. MCP tokens are not REST tokens. Its connector has no narrow permission scopes and exposes all available tools; client tool restrictions/approvals do not shrink that provider grant. Verify the actual connected schemas support complete bounded reads and atomic name/notes/project creation, or stop.

Native **monday MCP** uses `https://mcp.monday.com/mcp`. The Skill needs schema inspection and bounded reads via `all_monday_api`, which **can also mutate**; the Skill allows only read queries through it, and reviewed atomic creation through `create_item`. No provider-enforced restricted endpoint is verified for this package. If the client cannot enforce the required approvals, expose exact account/edit/schema evidence, or create the complete long-text body and marker atomically, stop rather than approximate. Gmail's native connector must supply enriched label/header/snippet metadata; older versions without it must stop. Skills are procedural instructions, **not security sandboxes or a promise of hosted/native API parity**. Native clients may retain their own credentials; the hosted RAM-only policy does not cover them.

#### Approval, duplicate checks and ephemeral sessions

1. Connect both providers in the same browser session, choose authorized source/destination resources, and take a **read-only** preview. Resource selectors accept authorized choices rather than arbitrary URLs or pasted private data.
2. Review the exact proposed bodies, destination, recipients (for drafts), and Create/Skip evidence. Approve a server-owned, session/potion/selection-bound UUID snapshot valid for **at most five minutes**, further shortened by session/provider expiry. Run accepts **only `previewId`**, not client-provided write content. Changing source, destination or date, reconnecting, refreshing resources, replacing the preview, or expiry requires a new preview and consent.
3. Run consumes the snapshot once; it does not fetch extra source items after approval. Stable import markers, not similar titles alone, identify duplicates. Every reviewed Skip is reverified before writes; a disappeared match requires fresh approval, never a surprise replacement. Duplicate checks stop at strict **100-record verification bounds** when evidence is incomplete; narrow the selection instead of assuming no match.
4. Results show confirmed created/skipped counts and safe direct destination/item links, including partial failures. A failed write may have completed without confirmation; **no rollback, automatic retry, exactly-once guarantee, or cross-session race exclusion** is promised. Inspect the destination before retrying with a fresh approved snapshot. An already in-flight write can finish after disconnect, but its late response cannot repopulate cleared page content or renew the cleared session.
5. Both connections and selected resources stay ready after successful, empty, duplicate-only, or failed run attempts while the session remains live. Attempts renew the **20-minute** RAM session, not an expired provider access token. Provider token expiry can end readiness sooner; **refresh tokens are not stored or used**. Disconnect, session expiry, and process restart discard access. Clearing PotionDex does not revoke the provider's grant or undo writes.

Private previews, resources, recipients, and evidence live only in isolated server RAM/current-page DOM. They are not persisted to browser storage or sent to analytics. Navigation/pagehide clears rendered private evidence. The optional public Potion Belt is separate; without pinning, these desk tests require **zero localStorage and sessionStorage entries**.

The existing deployment boundaries also apply here: one Node process or sticky routing to the owning process, no restart/failover session persistence, and a **shared limit of 20 active resource/preview/run operations across the legacy and ten generic desks**. The session ceiling and bounds are safety limits, not load-test results. Apply ingress limits, monitor provider quotas, keep trusted-host/HTTPS forwarding and CSRF checks intact, and plan an explicitly ephemeral distributed design before scaling.

These are user-triggered desks, not subscriptions: **no unattended schedules, automatic source/preview refresh, automatic retries or OAuth token auto-refresh**. Status/resource reloads on page load, explicit refresh, run completion or expiry are not ongoing synchronization. Reloading resources or taking a fresh preview requires renewed review; extending a live RAM session does not extend a provider grant.

#### Regression checks and release evidence

Run `npm run typecheck`, `npm test`, then `npm run build`, then `npm run test:browser` (legacy desk, ten-flow generic suite, then discovery/information-page checks). `npm run test:automation-browser` and `npm run test:discovery-browser` run their suites against an **already fresh build**. Playwright Chromium must be installed locally first (Playwright's browser installer is separate from npm dependencies). TypeScript is an explicit development dependency; the migrated root Vite is **8.4.3**, aligned with Astro 7.

Recipe/remix data no longer uses `define:vars`: JSON blocks escape `<` as the
literal sequence `\u003c`, and remix Skill values are assigned through DOM
properties rather than interpolated into textarea HTML. Browser regressions
verify malicious-looking instructions remain literal and edits survive Skill
add/remove actions. Zod 4's stricter UUID checks remain intact; invalid synthetic
Linear fixtures were corrected rather than weakening production validation.

[tests/automation-runtime.browser.mjs](tests/automation-runtime.browser.mjs) starts an isolated built Node server on a free loopback port, clears inherited provider credentials, and blocks external browser traffic. Actual disconnected routes/headers/guards and shelf/native links are tested against that server. Authorized browser scenarios use **per-context mocked application API responses**, checking exact request bodies, isolation, read-only preview/consent, expiration with a controlled browser clock, repeat sessions, duplicate evidence, literal script-like text, safe links, recipients/draft-only UI, partial counts, delayed-response disconnect cleanup, pagehide, storage and mobile overflow.

These tests **do not verify authenticated live-provider OAuth, real provider response contracts, grants, deliveries, or writes**. Before release, separately validate registered applications, exact callbacks, granted scopes, consent/review status, and real preview/write/duplicate behavior using controlled test accounts. Passing mocked tests or a build is not evidence that a production provider integration is ready.

Use the [operator pilot checklist](docs/PILOT_CHECKLIST.md) for Coolify deployment, permission disclosures and externally owned-account acceptance. Neither these docs nor a configured flag establishes that unknown credentials work, live authorization has passed, or legal/provider compliance has been achieved.

### Discovery and local shortcuts

Search matches public Potion/app names, taglines, tags and ritual labels. Goal,
ritual and runtime filters combine; native setup is available for every card,
while “Brew here” limits the shelf to implemented hosted routes. None of these
filters runs a workflow, verifies OAuth configuration or sends search values to
a search analytics event. Without JavaScript, the complete gallery and links
remain available. Today's Brew walks a stable, sorted live-data deck at midnight
UTC; data is fetched when the selected workflow runs, not by the spotlight.

Belt storage validates known public IDs, removes duplicates and caps at five.
Pins immediately update the shelf. Blocked storage degrades to in-memory shortcuts
for that visit; failed clipboard access provides a selectable manual starter.
Only successful starter-copy actions record local UTC copy days (up to 366),
never completed workflows. Old mixed pin/copy streak records are not relabeled
as confirmed copy days. Privacy controls clear Belt/activity/setup marks only,
not unrelated application storage, provider grants or hosted session cookies.

## Data

- Pantry: [src/data/pantry.json](src/data/pantry.json)
- Potions: JSON entries in [src/data/potions/8-am-reality-check.json](src/data/potions/8-am-reality-check.json) and the neighboring Potion files
- Zod collections: [src/content.config.ts](src/content.config.ts), using `astro/zod`, a `file` loader for individual Pantry ingredients and a `glob` loader for Potion JSON. Public callers map collection entries to their data; the legacy collection configuration was removed.

## License

MIT. See [LICENSE](LICENSE).

## Support

For help, start at [/support](https://potiondex.com/support). Report only non-sensitive bugs and ideas in [GitHub issues](https://github.com/georgesmith9914/potiondex/issues); issues are public, and community responses are best-effort. Never attach tokens, cookies, callback URLs, HAR files, private records or raw provider responses. A private security-reporting route has not been verified; request a private route without posting details if needed.

PotionDex is free and open source. You can help keep the project, verified Pantry, and community reviews growing:

- [GitHub Sponsors](https://github.com/sponsors/georgesmith9914)
- [Support on Ko-fi](https://ko-fi.com/M1P22BJ8BB)

Community Potions can include an optional `tip_url` for their creator. Platforms such as Ko-fi or a personal funding page can be used once their public URL is provided.
