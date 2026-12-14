# PotionDex — work log and next-session handoff

## Resumed work: 2026-12-14 — current status

**Local feature slice validated; full roadmap and public launch are not complete.**
Base revision is `d070e1f`. The implementation and security migration are on review
branch `feat/discovery-slack-security`; consult Git history and remote refs for
the saved revision. These checks are local, not a verified deployment; no provider credentials, production
configuration or live customer records were changed. Existing README/docs edits
found at resume were preserved and extended. Do not push `main` and auto-deploy
an unverified major upgrade; review the branch before merging.

### Completed and verified locally

- [x] Outcome-led homepage, app/text search, combined goal/runtime/ritual filters,
      clear/reset/empty states, and a visible distinction between hosted brewing
      and native-client setup. Keep legacy Linear→Notion first and discoverable
      on mobile and without JavaScript.
- [x] Stable sorted live-data daily spotlight rotating at midnight UTC, with no
      claim that background fetching or brewing occurs.
- [x] Validated five-ID Potion Belt, immediate pin rendering, quick-launch links,
      cross-tab changes, blocked/corrupted-storage handling, manual clipboard
      fallback, visible keyboard focus and reduced-motion behavior.
- [x] Successful starter-copy days use a separate explicit activity kind. Pins
      never count as completed brews or copies; old mixed streak data is not
      relabeled. Recipe-page shortcuts use the same validated representation.
- [x] **Slack → Asana** (`slack-asana-intake`) and **Slack → monday**
      (`slack-monday-intake`): selected channel/UTC day, at most ten human messages,
      literal reviewed output, stable exact source markers, existing one-use
      approval/runtime guards and destination checks. No AI task inference,
      Slack posting, assignments or deadlines. Native cards/Skills/export guides,
      OAuth routing and regression tests included.
- [x] Public `/privacy`, `/terms`, `/support`, linked before account connections
      and from public discovery. No invented contact company/email, confidential
      reporting channel, legal certification or provider-review claim.
- [x] README and `.env.example` reconciled with **ten generic hosted desks plus
      legacy Linear→Notion**. Added `docs/PILOT_CHECKLIST.md` and
      `docs/DATA_HANDLING.md` with explicit external-account acceptance gates.
- [x] Publishing uses runtime-only `process.env` credentials and sanitized
      uncertain-failure messages; mocked regression tests make no real GitHub PRs.
- [x] Full TypeScript checking now passes. Fixed legacy closure narrowing and
      test-state typing; declared TypeScript and an Astro-compatible Vite major
      explicitly instead of masking incompatible Tailwind plugin types.
- [x] Security migration: Astro **7.5.1**, Node adapter **11.2.0**, Zod **4.6.7**,
      Vite **8.4.3**. Node minimum **22.23.4** in [package.json](package.json),
      [.nvmrc](.nvmrc), and both [Dockerfile](Dockerfile) stages
      (`node:22.23.4-alpine`). This supersedes the brief's Astro 5 target.
- [x] Modern [src/content.config.ts](src/content.config.ts) replaces the removed
      legacy configuration: `astro/zod`, a `file` loader per Pantry ingredient,
      `glob` for Potions, and mapped public collection entries. Zod 4's stricter
      UUID checks required valid synthetic Linear fixtures, not weaker checks.
- [x] Recipe/remix no longer uses `define:vars`; JSON escapes `<` to literal
      `\u003c`. Skill fields use DOM value assignments, not textarea HTML
      interpolation; browser regressions retain malicious-looking literal
      instructions and edits across Skill add/remove.
- [x] Legacy sync preflights **all reviewed Skips before the first write** and
      rechecks during execution. Mixed earlier-Create/later-stale-Skip test
      verifies no writes on preflight failure; independent sessions can still race.
- [x] Publish JSON has an actual streaming **128 KiB** byte cap, including
      absent/deceptive Content-Length (413 overflow, 400 malformed). Its
      five/IP/minute map evicts stale keys, caps at **1,024**, and returns 429
      to new IPs when full. Runtime credentials and safe errors remain intact.

Latest executed checks (2026-12-14), using isolated Node **22.23.4** / npm
**11.6.2** via
`npx --yes --package=node@22.23.4 --package=npm@11.6.2 --call "npm ..."`:
system Node **22.19** is untouched and below the supported minimum.

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm ci` | Passed from the lockfile under supported Node |
| `npm run audit:security` | Passed high/critical threshold; five moderate entries remain |
| `npm test` | **732 tests passed across 13 files** |
| `npm run build` | Passed; 16 recipe pages plus three information routes |
| `npm run test:browser` | Passed: legacy desk, **ten-flow** generic desk suite, discovery/recipe-shortcut/information-page suite |
| `git diff --check` | Passed |
| Fresh installed dependency audit | **5 moderate; 0 critical, 0 high, 0 low** |

Authorized provider/browser and publishing scenarios are mocked, **not live
OAuth/write acceptance**. Browser suites start isolated loopback servers and do
not alter a running production server. The dependency audit is not clean. No
Docker build, Coolify/deployment or live-provider acceptance was performed.

### Residual dependency gate — explicit release decision still required

**Historical pre-migration audit:** 9 entries (1 critical, 4 high, 3 moderate,
1 low), including Astro AVIF-image RCE, Node Host parsing and Zod collection-memory
advisories. **Fresh installed post-migration audit:** 5 moderate, zero
critical/high/low. All prior critical/high advisories are absent in that audit;
this is not a penetration test, exploit assessment or production clearance.

Residual graph: `@astrojs/node → astro → svgo@4.1.0 → css-select@6.0.0 →
css-what@7.0.0`, plus SVGO's direct `css-what@7.0.0`. Three advisories affect
`css-what <8.1.0`: GHSA-4x64-245j-54h4 (structural-delimiter CSS injection),
GHSA-2xp8-p559-r942 (deep selector parse stack), GHSA-9j36-46c5-8qff (deep AST
stringify stack). Latest SVGO 4.1.0 supports css-what ^7 / css-select ^6; no
supported upstream combination clearing the remainder is confirmed. Do not force
unsupported major overrides or downgrade to Astro 5.15.9 / adapter 10.0.1,
reintroducing serious findings. See [dependency security](docs/DEPENDENCY_SECURITY.md)
for advisory links and the limited SVG source inspection; it is not an
unreachability claim. `audit:security` (`npm audit --audit-level=high`) passed
after a clean lockfile install; that threshold permits moderate findings and
does not establish a clean audit.

### Still pending — do not report these finished

1. Residual moderate-advisory exposure assessment and explicit release decision
      above; review the branch before merging. Docker build and controlled Coolify
      deployment, actual infrastructure logging/retention and ingress limits,
      legal/provider review, external-account OAuth/write/duplicate verification
      and native-client acceptance remain uncompleted gates.
2. Google Sheets enquiry/follow-up tracking and Drive attachment filing.
3. Project-fact client-update Gmail drafts for Asana/monday. Slack intake is now
   implemented, but these outgoing update workflows are **not**.
4. Demand-led Trello/ClickUp, Calendly, Outlook/Microsoft 365, Pipedrive, and
   read-only QuickBooks/Xero review/draft workflows; factual digests, lead capture
   and native meeting aftercare remain experiments, not shipped capabilities.
5. Real pilot recruitment and usefulness/return-use validation. No evidence that
   the provisional agency ICP or thousand-user throughput has been validated.

The 2026-12-13 sections below are a historical checkpoint; this section supersedes
their old workflow counts, pending UI/docs status, test totals, branch and
priority order. Historical entries below are preserved, not current claims.

## Checkpoint: 2026-12-13

**Purpose:** save the changes so far and resume in the next session. This is a
work-in-progress checkpoint, not a claim that every requested integration is
finished, deployed, or authenticated against live provider accounts.

Starting revision: `21a3a01` (`feat: add five review-first OAuth automation potions`).
The checkpoint commit containing this log adds the work described below. Consult
Git history for its revision; do not confuse a push with a verified deployment.

## Implemented in this checkpoint

- **Starred → Started** (`gmail-linear-tasks`): Gmail STARRED or an actual
  user-defined label → explicitly reviewed new Linear issues.
- **Starred → Started · Asana** (`gmail-asana-tasks`): the same factual mail
  snapshot → new tasks in a selected authorized workspace/team/project.
- **Starred → Started · monday** (`gmail-monday-items`): the same factual mail
  snapshot → new items in a selected editable account/workspace/board/group and
  existing long-text column. The full reviewed content and marker are written
  atomically; content exceeding the supported limit stops instead of truncating.
- Matching Potion JSON, procedural Skills, curated pantry entries, native Equip
  guidance, hosted catalog metadata, private brewing UI, and regression coverage.
- Asana and monday provider adapters in `src/utils/automation-task-adapters.ts`;
  fixed API targets, bounded verification, exact destination checks, stable
  duplicate markers, and no inferred assignees/deadlines or Gmail mutations.
- Asana OAuth and monday OAuth 2.1 / S256 PKCE support. PKCE state and access
  tokens remain session-scoped RAM only; refresh tokens are not stored or used.
- Shared browser-safe Asana/monday evidence-link validation in
  `src/utils/automation-links.ts`.

The new task Potions read at most ten messages carrying the selected label when
read. They are **not date-filtered**, do not infer tasks from prose, and leave
Gmail unchanged. Review disclosed subject truncation/fallbacks and exact output
before approval. Existing one-use previews, temporary sessions, all-Skip
preflight, shared operation limits, and fail-closed duplicate checks still apply.

## Verified at this checkpoint

Executed on 2026-12-13 against the current source, not a stale build:

| Check | Result |
| --- | --- |
| `npm test` | **545 tests passed across 9 files** |
| `npm run build` | **Passed**, including all three new recipe pages |
| `npm run test:browser` | **Passed**: legacy Linear→Notion suite followed by eight generic hosted-flow scenarios |
| Editor diagnostics | No errors reported |
| `git diff --check` | Passed before adding this documentation; repeat before commit |

The previous reported failing test run is superseded by these results. There
are no known failing tests from this checkpoint's runs. Browser/provider tests
use mocks for authorized flows. **They do not verify real OAuth grants, provider
API response contracts, real task/item creation, or production consent approval.**

## Resume here — priority order

### 1. Verify and deploy the current slice before expanding

- [ ] Confirm the checkpoint revision is deployed in Coolify; a successful push
      or health endpoint alone does not establish feature readiness.
- [ ] Configure operator-owned Google, Asana, and monday OAuth applications;
      never insert a global user's access token, destination, or private content.
- [ ] Add current Asana/monday behavior, permissions, bounds, native-client
      limitations, and setup to README. It still describes the older five-flow
      release. `.env.example` contains new blank variable names and setup notes.
- [ ] Update homepage copy that still says “Five” now that the generic catalog
      contains eight flows. Do not remove the prominent legacy Linear→Notion
      entry or regress its mobile/no-JavaScript discovery tests.
- [ ] Test live with controlled accounts **outside the operator's workspace**:
      OAuth → exact resource selection → read-only preview → approval → real
      write → result links → fresh preview showing verified duplicates.
- [ ] Exercise denial, missing scopes, expiry, reconnect, changed permissions,
      changed board schema, incomplete pagination, partial writes, and disconnect.
- [ ] Confirm Asana workspace/team/project identity, monday account/edit access,
      group and long-text column, and exact atomic content in real responses.
- [ ] Verify native MCP tools and OAuth/client compatibility separately from
      hosted REST adapters. A valid exported URL is not universal one-click auth.

Operator runtime credentials added by this checkpoint:

- `ASANA_CLIENT_ID`, `ASANA_CLIENT_SECRET`
- `MONDAY_CLIENT_ID`, `MONDAY_CLIENT_SECRET`
- Existing `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` for Gmail
- Existing `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET` for the Linear variant

Register exact callbacks beneath the configured public `OAUTH_REDIRECT_BASE`:

- `/api/private/oauth/callback?provider=gmail`
- `/api/private/oauth/callback?provider=asana`
- `/api/private/oauth/callback?provider=monday`

Keep `OAUTH_REDIRECT_BASE` at build **and** runtime. Keep client secrets
runtime-only, never `PUBLIC_`. monday new-app authorization uses PKCE; do not
replace it with a personal token. Provider app distribution, consent, API
enablement, applicable review requirements, and account restrictions must be
checked in the actual provider consoles. Never put secrets in this log.

### 2. Finish the approachable daily-use experience (not implemented yet)

- [ ] Lead with a clear benefit for a provisional ICP: owners/operators of
      2–10-person digital agencies or consultancies, using their existing apps.
      This remains a hypothesis, not a validated customer segment.
- [ ] Add goal-based discovery: “Turn important emails into tasks”, “Prepare
      for tomorrow”, “Draft client follow-ups”, and a small personal/play shelf.
- [ ] Place search and usable filters near the gallery; explain hosted versus
      native runtime and setup requirements without MCP jargon in primary copy.
- [ ] Improve Potion Belt empty states, quick launch, safe storage handling,
      and feedback. Keep only public Potion IDs/local activity locally; never
      private messages, recipients, provider resources, previews, or tokens.
- [ ] Use optional, truthful encouragement rather than guilt-based streaks;
      copying a starter prompt must not be presented as a confirmed completed brew.
- [ ] Respect keyboard access, mobile layouts, reduced motion, and visitors
      without JavaScript. Retain all privacy cleanup regression assertions.

### 3. Continue the requested integration backlog one slice at a time

**Not implemented in this checkpoint:**

1. **Google Sheets** — reviewed enquiry/follow-up tracking; new scoped adapter,
   schema/resource selection, duplicate evidence, native allowlist and tests.
2. **Google Drive** — selected email attachments → chosen client folder;
   streaming/size/type safeguards, safe filenames, permissions, duplicate checks,
   and no arbitrary URL fetching or persistent private file staging.
3. **Additional Asana/monday workflows** — selected Slack messages → tasks/items;
   project facts → reviewed client-update Gmail drafts. Current new cards are
   Gmail intake only; these additional flows are not shipped.
4. **Trello / ClickUp** — choose based on pilot customer demand rather than
   adding both logos without validated use cases.
5. **Calendly** — factual preparation for selected client appointments.
6. **Outlook / Microsoft 365** — separate Microsoft OAuth and resource adapters,
   not a cosmetic Gmail variant.
7. **Pipedrive** — due activity/deal follow-up drafts, never guessed recipients
   or automatic email sending.
8. **QuickBooks / Xero** — read-only invoice review and explicit reminder drafts;
   treat financial data and correctness as higher-risk work.

Previously discussed experiments also remain pending: factual feed/news brief,
form/Sheet-to-CRM lead capture, and native-first meeting-note action extraction.
Meeting notes/transcripts are required for action extraction; calendar metadata
alone is insufficient. Verify any new native MCP before curating it into pantry.

For each slice: verify official APIs and OAuth → typed adapter and native Skill
→ exact preview/approval → isolation/duplicate/partial-failure tests → browser
tests → setup docs → controlled authenticated validation. Do not claim all SaaS
are supported merely because a provider or card entry exists.

### 4. Close pilot launch gaps

- [ ] Add clear privacy/data-handling, terms/limitations, and support information
      appropriate for external business users; obtain review where necessary.
- [ ] Distinguish user-triggered brewing from unattended/background automation.
      Twenty-minute RAM connections are not durable scheduled connections.
- [ ] Recruit 3–5 narrowly matched pilot businesses, observe their first useful
      workflow, and evaluate voluntary repeat use before a broad launch.
- [ ] Configure provider apps and validate consent before recording promotional
      demos. Use controlled non-sensitive data; do not publish codes or tokens.

## Deployment / verification cautions

- Last recorded **pre-checkpoint** public inspection on 2026-12-13 showed Linear
  and Notion configured; Google, Slack, GitHub, and HubSpot were unconfigured;
  the new Gmail→Linear route was absent. **Recheck after deployment:** this is a
  historical observation, not an assertion about tomorrow's configuration.
- A configured flag confirms credentials are present, not valid or approved.
- Hosted execution is deterministic provider REST logic, not arbitrary MCP or
  Skill interpretation and not hosted LLM inference. Skills guide compatible
  native AI clients; they are not security sandboxes.
- RAM state requires one Node process or sticky routing; restarts clear access.
  No claim of tested thousand-user throughput. Keep CSRF enabled and trusted
  Host/HTTPS forwarding correct.
- Independent sessions can race; no exactly-once or rollback guarantee. Failed
  writes may have completed. Confirm the destination before approving a retry.

## Handy next-session checks

- Inspect `git status --short` and the latest commit before editing.
- Read this log, `.env.example`, catalog, adapters, and focused tests before
  adding another provider. Preserve unrelated work and never print secrets.
- Run `npm test`, `npm run build`, `npm run test:browser`, and
  `git diff --check` before calling the next slice validated.
- Windows PowerShell: chain commands with `;`, not `&&`.
- Git identity: `georgesmith9914 <georgesmith9914@users.noreply.github.com>`.
- Current remote: `origin`, branch `main`. Ask/check release expectations
  before calling a pushed checkpoint deployed or publicly launch-ready.