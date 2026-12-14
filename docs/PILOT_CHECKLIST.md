# Hosted pilot: operator acceptance checklist

Use this as a release gate, not a record of completed testing. **All boxes start unchecked.** Source inspection, mocked tests, a healthy container, visible cards and configured flags do not prove live OAuth, valid credentials, external distribution approval, delivery or legal compliance. Use controlled, non-sensitive fixtures and authorized participants; never record secrets, callback codes/state, private message content or raw provider responses here.

Scope: ten generic hosted desks plus the separate legacy Linear→Notion desk. Hosted execution is deterministic provider REST/GraphQL logic, not an LLM, MCP proxy or Skill interpreter. Native Equip requires separate client/provider acceptance; its Skills are not security sandboxes. See the [README](../README.md) for workflow and native limitations.

## 1. Release and Coolify build/runtime gate

Local evidence (2026-12-14, not live acceptance): review branch
`feat/discovery-slack-security` has Astro **7.5.1**, adapter **11.2.0**, Zod
**4.6.7**, Vite **8.4.3**, Node minimum **22.23.4** and both Docker stages pinned
to `node:22.23.4-alpine`. Isolated Node 22.23.4 / npm 11.6.2 passed typecheck,
**732 tests / 13 files**, production build and all three browser suites, including
literal malicious-looking remix instructions/edit retention. System Node 22.19
is unchanged and unsupported. The fresh installed audit has **5 moderate, zero
critical/high/low** entries; no Docker build, Coolify/deployment or live-provider
acceptance was performed. Check Git history/remote refs for the saved migration
revision; these results do not complete any acceptance box below. A clean
`npm ci` and `npm run audit:security` passed; the latter allows moderate findings.

- [ ] Record the intended Git revision, operator, date, public origin and non-sensitive pass/fail evidence in the release record. Confirm Coolify builds/deploys that revision; a push is not a deployment. Preserve unrelated work.
- [ ] Resolve the [residual dependency security gate](DEPENDENCY_SECURITY.md): review the three css-what advisories and record an explicit release decision. No supported upstream combination clearing the five moderate entries is confirmed. Do not force unsupported overrides or downgrade to Astro 5.15.9 / adapter 10.0.1; do not equate a high-severity audit threshold with a clean audit.
- [ ] Review the migration branch before merging; do not auto-deploy this unverified major upgrade from `main`. Use Node >=22.23.4 and `npm ci` on a clean checkout.
- [ ] Run `npm run typecheck`, `npm test`, `npm run build`, then `npm run test:browser` against the fresh build, with Playwright Chromium installed. Record actual results, not historical counts from the [work log](../WORK_LOG.md). Authorized test scenarios are mocked, not live acceptance.
- [ ] Deploy the standalone Node image from the [Dockerfile](../Dockerfile). Route the public HTTPS service to port **4321**, with `HOST=0.0.0.0`, `PORT=4321`, production runtime and the built Node entry point. Start with **one Node process/replica**.
- [ ] Set `OAUTH_REDIRECT_BASE` to the exact public HTTPS **origin**, e.g. `https://potiondex.com`, with no path, query, fragment or credentials. Supply the same value as the Docker **build argument** and the **runtime environment variable**. Rebuild when changing domains: the [Astro trusted-host allowlist](../astro.config.mjs) is compiled at build time; OAuth and mutation-origin checks use runtime configuration.
- [ ] Set only operator-owned app client ID/secret pairs from [.env.example](../.env.example) in the server's runtime secret configuration. Never use `PUBLIC_` variables, baked image/build secrets, exported native configs, personal access tokens, or a global user's token/destination. `OAUTH_REDIRECT_BASE` is not a secret. Do not copy real values into documentation or screenshots.
- [ ] If community publishing is enabled, configure its separate `GITHUB_TOKEN`, `GITHUB_REPO_OWNER`, `GITHUB_REPO_NAME`. They are not hosted GitHub OAuth credentials. Leave unrelated features unconfigured rather than assuming unknown credentials work.
- [ ] Publishing and hosted OAuth both read runtime `process.env`; confirm the deployed server receives its intended secrets, never build arguments or `PUBLIC_` values. Test only a deliberate non-sensitive public contribution with permission. A publishing failure can leave a branch/PR behind; inspect before retrying.
- [ ] Preserve the public Host/forwarded host and HTTPS protocol through Coolify's trusted proxy. Keep Astro CSRF protection enabled and exact mutation `Origin` checks intact. Test same-origin preview/run through the **public domain**, not just loopback; a different origin must be rejected. Do not bypass these guards to fix deployment errors.
- [ ] Configure `GET /api/health` as a container health check and verify a 200 JSON response through the deployed service. Separately inspect the eleven desk routes and their disconnected/configured states. Health/configured status is not a provider credential check.
- [ ] Ensure outbound HTTPS reaches each required provider authorization/token/API endpoint. Rebuild/redeploy or restart after credential changes; warn participants that restarts clear sessions.
- [ ] Disable proxy/CDN caching for private pages/API responses; verify `Cache-Control: no-store` on private APIs and secure, HttpOnly, SameSite session/state cookies over public HTTPS. Keep callback query strings, cookies, authorization headers and private payloads out of proxy/APM/error logs, analytics, recordings and support captures. Verify operational logging configuration rather than assuming source-level redaction covers infrastructure.
- [ ] Apply ingress rate limits to OAuth connection, resource/page search, preview and execution endpoints. Monitor process memory, active operations, provider quotas, 429s and safe error references without collecting private payloads. Define a stop/rollback-to-disabled-service procedure; deployment rollback cannot undo provider writes.

## 2. Exact provider callbacks and application setup

Replace only the example origin below with the deployment's configured origin. Register the **full exact URI including `?provider=…`**; Calendar and Gmail are separate callbacks on the same Google web app. Never register the desk URL as the OAuth callback.

| Provider | Runtime app credentials | Exact callback at example origin |
| --- | --- | --- |
| Linear | `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=linear` |
| Notion | `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=notion` |
| Slack | `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=slack` |
| GitHub | `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=github` |
| Google Calendar | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=calendar` |
| Gmail | Same Google app credentials | `https://potiondex.com/api/private/oauth/callback?provider=gmail` |
| HubSpot | `HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=hubspot` |
| Asana | `ASANA_CLIENT_ID`, `ASANA_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=asana` |
| monday | `MONDAY_CLIENT_ID`, `MONDAY_CLIENT_SECRET` | `https://potiondex.com/api/private/oauth/callback?provider=monday` |

- [ ] For **each enabled provider**, verify in its actual console: app ownership, matching credential pair, exact redirect, external audience/distribution/install settings, required APIs/capabilities, consent text, account/plan restrictions, admin approval, quotas and any current review requirements. Record pending requirements as blockers. An operator-only development integration is not a public multi-user release.
- [ ] Configure a public Notion integration with read/insert-content capabilities and user-selected page sharing. Configure Linear external distribution with the scope appropriate to the desk; never replace consent with an internal integration token.
- [ ] Use Slack **user OAuth**, not bot scopes/tokens; confirm workspace install policies and access to selected public/private channels. Native Slack fixed-app access is separate from this hosted app.
- [ ] Enable Calendar API and Gmail API in the same Google project; configure web OAuth, both callbacks, audience, consent screen and authorized domains. Add explicit test users while in testing. Determine applicable Google verification/security-assessment requirements or exemptions for restricted Gmail scopes; test-user success is not production approval.
- [ ] Configure HubSpot OAuth for distributable access to intended accounts and real deal/contact associations. Verify account restrictions before offering the flow.
- [ ] Configure Asana REST OAuth with all **five** scopes below, including `teams:read`. Verify PKCE and active token-info client/scopes/expiry checks succeed with the actual app. Native Asana MCP v2 is a separate workspace-scoped connector; its tokens cannot substitute for REST OAuth.
- [ ] Configure monday's **new-app OAuth 2.1 / S256 PKCE**: authorize at `https://auth.monday.com/oauth2/authorize`, exchange at `https://auth.monday.com/oauth_ms/oauth/token`. Verify callback issuer `https://auth.monday.com` and `status=success`, complete scopes and token expiry. Do not substitute legacy authorization or a personal token. Verify actual responses against pinned API version `2026-10`.
- [ ] Test callback handling without capturing full URLs: same-browser, one-use state/cookie is required. A dropped provider query hint can be resolved from server-held state; a conflicting hint must fail. After denial/expired code/state, start a fresh connection from the desk—never refresh/replay/share a callback URL. Share only safe diagnostic references. A credential failure requires operator correction/redeploy, not repeated end-user consent.

## 3. Permission disclosures before recruitment

Disclose **both actual adapter behavior and the wider underlying grant** in participant guidance. Client tool allowlists, Skills and review checkboxes do not narrow provider authorization. Verify the granted scopes, not just the requested authorization URL. Reconnect if switching Potions requires more scopes; a prior connection may not be ready.

| Provider | Hosted request/capability | Required plain-English disclosure |
| --- | --- | --- |
| Linear | Legacy: `read`; Slack/Gmail intake: `read`, `write` | Reads authorized issues/teams; intake creates reviewed issues. Write grants permit more than creation. |
| Notion | Public integration read/insert content, explicitly shared pages | Reads shared pages and creates reviewed child pages, not an unrestricted workspace grant. |
| Slack | Both: `channels:read`, `groups:read`, `channels:history`, `groups:history`; intake: `users:read`; digest: `chat:write` | Reads accessible channels/history (also for digest duplicates); digest posts **as the authorized user**, not a bot. |
| GitHub | Classic OAuth `repo` | Adapter only reads repos/PRs/releases; **the grant also permits repository writes**. |
| Calendar | `https://www.googleapis.com/auth/calendar.readonly` | Reads authorized calendars/events; does not change Calendar. |
| Gmail | All mail flows: `https://www.googleapis.com/auth/gmail.readonly`; follow-up also: `https://www.googleapis.com/auth/gmail.compose` | Intake leaves Gmail unchanged. Follow-up creates reviewed drafts only; **compose also permits sending at provider level**. Label selection does not narrow the mail-wide OAuth grant. |
| HubSpot | `crm.objects.deals.read`, `crm.objects.contacts.read` | Reads deals/pipelines and associated contact emails; no CRM writes or guessed recipients. |
| Asana | `workspaces:read`, `teams:read`, `projects:read`, `tasks:read`, `tasks:write` | Reads workspace/team/project/task data, creates reviewed new tasks; **task-write also permits changes to existing tasks**. Project selection does not narrow the token grant. |
| monday | `account:read`, `boards:read`, `boards:write` | Reads account/board structure/content and creates reviewed items with one chosen long-text column; **board-write permits broader changes**. Selection/approval does not narrow scopes. |

- [ ] Explain that optional hosted processing sends requests to providers. Access tokens stay in isolated **server RAM only**, never page DOM/browser storage; source facts, selections, previews and evidence live temporarily in server RAM/current-page DOM. No hosted LLM inference or conversation store. Native clients have their own LLM, credential/storage and provider terms; hosted retention statements do not cover them.
- [ ] Explain source/destination data sharing: the approved mail headers/snippet/source link become content in the chosen task/page/board, readable under **destination** permissions. Ask participants to use non-sensitive fixtures and confirm intended audience before writing.
- [ ] Provide reviewed privacy/data-handling, terms/limitations, support/contact and provider-grant revocation guidance appropriate to the pilot. Obtain needed specialist review; this checklist is **not legal advice or certification of legal/provider compliance**. Do not mark public distribution ready while required reviews are unresolved.
- [ ] Open `/privacy`, `/terms` and `/support` on the deployed origin, including keyboard, narrow-screen and JavaScript-disabled checks. Verify cross-links and the privacy page's local-data control. The pages must not imply a verified company/contact address or private security channel. Public issues are for non-sensitive reports only; establish and verify a private route before soliciting private evidence.
- [ ] Verify public homepage/recipe/remix Umami behavior and the analytics host's real configuration/retention. Verify no analytics/private payload capture on private desks. Record actual hosting/proxy request-metadata retention and redaction controls separately; a source review cannot establish them. The information layout itself does not load analytics.

## 4. Externally owned-account acceptance

Recruit controlled participants whose accounts/workspaces are **outside the operator's organization/workspace**. Use only accounts they own/control or are authorized to test. Document actual pass/fail for each enabled flow; mark an untested/blocked flow unavailable rather than generalizing from another provider or an operator account.

For **every row**, complete: external OAuth → exact authorized selection → read-only preview → explicit approval → one real write → verified result links/content → fresh preview with verified Skip evidence. Test empty input too: per-record imports with zero candidates write nothing; digest/prep flows can propose an explicit no-activity digest or blank prep page, which still requires review/approval. Use separate isolated browser contexts for two participants; neither may see or use the other's tokens, resources, previews or result links.

| Desk | Controlled fixture and acceptance evidence |
| --- | --- |
| Legacy `/private/linear-notion` | Up to ten recent Linear issues → selected shared Notion page. Verify exact stable Linear-ID paragraph, active direct-child match, skip links and no edits to Linear/existing pages. |
| `/private/brew/slack-linear-intake` | Selected UTC day, latest ten human messages (no bots/system entries) → selected team. Confirm original text, no inferred priorities/assignments. |
| `/private/brew/github-slack-digest` | Known merged PR/release on selected UTC day → exact channel. Verify factual digest and the authorized Slack user identity. |
| `/private/brew/calendar-notion-prep` | Selected calendar/UTC day (tomorrow default) → selected Notion page. Verify supplied agendas and blank questions, no invented meeting summaries. |
| `/private/brew/gmail-notion-inbox` | Chosen actual label, latest ten, no date picker/filter → selected Notion page. Verify Gmail-ID duplicate evidence independent of brew date. |
| `/private/brew/hubspot-gmail-followup` | Known due/overdue deal and unambiguous associated real contact email → Gmail **draft only**. Check exact recipient/body and no send. Missing addresses produce no proposed draft; ambiguous addresses must stop safely. |
| `/private/brew/gmail-linear-tasks` | STARRED and a real user label → selected team. Verify literal subject, metadata/snippet, exact marker and unchanged Gmail. |
| `/private/brew/gmail-asana-tasks` | STARRED/user label → exact active `workspace:team:project`. Verify task name, full notes and project membership together; explicit null team alone maps to `0`. |
| `/private/brew/gmail-monday-items` | STARRED/user label → exact `account:workspace:board:group:column`. Verify active/edit board, active group, existing `long_text` column and exact name/body/marker in one item creation, not a follow-up update. Explicit null workspace alone maps to `0`. |
| `/private/brew/slack-asana-intake` | Known human message in selected channel/UTC day → exact Asana workspace/team/project. Verify literal 180-character normalized title prefix, full verbatim text, stable channel/timestamp marker, unchanged Slack and no invented task fields. |
| `/private/brew/slack-monday-intake` | Same bounded channel/day snapshot → exact account/workspace/editable board/active group/existing long-text column. Verify full channel/timestamp title suffix, exact marker and full body written atomically within 2,000 characters. |

- [ ] For **all three Gmail→task variants**, prove only STARRED/user labels are offered, label membership is checked at read time, only latest ten are read, no extra pages/date filter/bodies/attachments and Gmail remains unchanged. Test a long Subject (disclosed 200-character title prefix), missing Subject (`(not supplied)` disclosure), literal script-like content and factual snippets. monday's name must append the Gmail ID. Preserve full reviewed Subject/body; never infer tasks, urgency, assignees or deadlines.
- [ ] Verify exact, destination-scoped marker lines—not matching titles, substrings or monday name suffixes—drive duplicates, independently of label/date. Test another label containing the same mail, a different destination, and variant-specific markers. All reviewed Skips must be preflighted before any writes; removing/moving one must require fresh preview/consent, not replacement creation.
- [ ] Asana: test complete discovery within 100 workspaces and **100 projects total**, exact workspace/team/project changes, inaccessible records, and completed tasks in duplicate scans. A selected project with more than 100 tasks or remaining pagination must stop **before accepting even an early match**; every listed task's notes/membership must be verified. No Premium search dependency, existing-task edits, comments or inferred assignments/dates.
- [ ] monday: test complete discovery within 100 boards and 100 selectable tuples; read-only/archived board, deleted group, changed account/workspace, removed/changed/inaccessible column must fail closed. Board-wide duplicate scan is bounded to 100 items; any remaining cursor/incomplete evidence stops even with an early match. Consider duplicates only in the exact active board/group/chosen column.
- [ ] monday: test complete body **including marker/newlines** at and above the supported **2,000-character** boundary. Over-limit content must stop before writes, never truncate/summarize/remove markers. Verify the atomic result and canonical account/board/item links; do not repair mismatched content automatically. Per-item atomic content does not guarantee batch atomicity/exactly-once.
- [ ] Verify preview creates nothing. Test unticked approval, payload tampering and snapshot reuse: run accepts only a session/potion/selection-bound `previewId`, consumed once, valid at most five minutes and shortened by session/provider expiry. Changing selection/date, reconnecting, refreshing resources or replacing preview requires fresh consent. Run must not fetch extra source content after approval.
- [ ] Exercise denied consent, partial/missing scopes, revoked access, token/session/preview expiry, reconnect, changed permissions/schema, malformed/incomplete pagination and provider quota/network errors. Verify actionable safe errors, no private raw response leakage, no automatic retries and no fabricated success.
- [ ] Exercise partial/uncertain writes: reconcile destination against confirmed created/skipped links/counts before a fresh preview/retry. A failed request may have written successfully. No rollback or exactly-once guarantee; concurrent independent sessions can still race. Never test races with real sensitive/production records.
- [ ] Disconnect/expire during a delayed request; a write already in flight may finish, but the late response must not recreate cleared page evidence or renew the cleared session. Navigation/pagehide clears rendered evidence; verify private data never enters localStorage/sessionStorage. Optional pinning may store only public Potion identity, not private desk data.
- [ ] In a controlled non-production deployment, connect **account A and account B in isolated browser contexts** and give each recognizable non-sensitive fixtures. Attempt cross-session preview-ID replay and resource substitution; both must fail without writes or evidence leakage. Complete one explicitly approved run for each and verify results in the correct account, not the operator's workspace.
- [ ] Restart that controlled Node process with both sessions connected and a preview pending. Both accounts must lose readiness; old cookies/preview IDs must not authorize work after restart. Reconnect and verify fresh review is necessary. Do not restart production merely to check a box.
- [ ] With participant approval and disposable fixtures, test two independent sessions targeting the same destination concurrently. Record real results, including possible duplicates; the gate is honest outcome/reconciliation and isolation, **not an unsupported promise that races cannot occur**. For partial/uncertain writes, check the provider before any fresh approval and document only non-sensitive counts/pass-fail evidence.
- [ ] Check keyboard/mobile use and safe provider links. Verify access changes using the external participant's session, never a global operator destination. Disconnect PotionDex, then independently revoke the provider grant where desired: disconnect does not revoke grants or undo writes.

## 5. Session, refresh and scaling limits to disclose

- [ ] Participants understand sessions/access tokens/selections/previews are **process-local RAM**, not durable connections. Sessions last **20 minutes** from connection or a qualifying completed brew attempt; renewal applies only while live and does not extend provider token expiry. Provider expiry can end readiness sooner. Disconnect, session expiry and process restart clear access. Expired RAM is swept periodically; clearing does not erase the provider's created records or grant.
- [ ] Explain **no OAuth token auto-refresh**: refresh tokens are not stored/used; PKCE verifiers are ephemeral server-only state. Reauthorize when needed. Merely viewing a desk does not promise to keep it connected.
- [ ] Explain **no automatic source/preview refresh or unattended schedules**: users must refresh resources/take a new preview and approve each run. Page-load/expiry/status checks and post-run resource reloads are not continuous synchronization. No automatic retries, rollback, cross-session locks or exactly-once delivery.
- [ ] Capacity planning accounts for ceilings of **10,000 live sessions**, **20,000 pending OAuth states** (ten-minute state lifetime), and **20 shared active resource/preview/execution operations per process** across legacy and generic desks. These are defensive bounds, **not load-test results or a thousand-user capacity claim**. Measure realistic provider traffic/latency and memory before expanding.
- [ ] Keep one process, or use proven sticky routing to the owning process for **all** OAuth/API requests. Sticky routing is not failover: restarts, autoscaling and deployments still lose RAM sessions. Do not claim replicas share tokens/locks or silently add disk persistence/backups.
- [ ] Before horizontal scale, design/review an explicitly ephemeral, protected short-TTL session service, distributed execution locks, provider-aware queues/rate limits and load tests. This is future work, not an implemented scaling guarantee.

## 6. Native acceptance and go/no-go

- [ ] Validate native Equip independently in each advertised client using its actual connected tool schemas, OAuth/transport and prerequisites (including local Google `uvx`/user OAuth). Never copy hosted app secrets into a native package or claim URL-only export equals working sign-in.
- [ ] Asana v2 connector: verify workspace-scoped authorization and all required reads/atomic creation. It lacks narrow connector scopes; all available tools may be granted. Tool restrictions/approvals do not shrink the grant. Missing exact capability means stop, not approximate hosted parity.
- [ ] monday connector: verify schema reads, account/edit evidence, bounded scans and atomic `create_item`. `all_monday_api` **can mutate**; the Skill's read-query-only rule is not provider-enforced scoping. No restricted endpoint is verified for this package. If approvals/capabilities cannot be enforced, do not enable this native workflow. Older Gmail MCP without enriched labels/headers/snippets must stop too.
- [ ] Recruit only a small, explicitly scoped pilot once enabled flows have external-account evidence and required provider/disclosure reviews are complete. Record unresolved blockers, owner and next step. Untested flows remain unverified; never report authenticated acceptance, working credentials or compliance based on documentation or mocks alone.

## 7. Release evidence template (not a completed acceptance record)

Keep one row per enabled desk and deployment revision in an operator-controlled release record. Never store account identities, private resource links, credentials, codes/state or message bodies in this public checklist. Use anonymous labels A/B for the two controlled participants. Do not tick live gates from mock results.

| Revision / desk | Deployed route + health | App configured + distribution checked | A/B live OAuth | Read-only preview + explicit write approval | Real content/result + fresh Skip | Restart / partial / race checks | Blocker / next owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Not yet recorded | Untested | Untested | Untested | Untested | Untested | Untested | Required before claiming acceptance |

**Deployed ≠ configured ≠ authenticated and tested.** Record the last three separately even if a single operator performs all of them. A passing build is a build result, a mocked browser run is a mock result, and legal/provider review is a separate release decision.