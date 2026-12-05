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

Copy `.env.example` and configure only the GitHub publishing credentials on the server:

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
