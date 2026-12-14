# Dependency security gate — 2026-12-14

**Status: migration validated locally; residual moderate gate remains open.**
The review branch `feat/discovery-slack-security` uses
Astro **7.5.1**, `@astrojs/node` **11.2.0**, Zod **4.6.7** and Vite **8.4.3**.
Node minimum **22.23.4** is declared in [package.json](../package.json), pinned in
[.nvmrc](../.nvmrc), and used by both [Dockerfile](../Dockerfile) stages
(`node:22.23.4-alpine`). This supersedes the product brief's Astro 5 target.

## Audit evidence: before and after

| Installed audit | Critical | High | Moderate | Low | Total entries |
| --- | --- | --- | --- | --- | --- |
| Historical, before migration: Astro 5.18.2 / adapter 9.x / Zod 3.25.76 | 1 | 4 | 3 | 1 | 9 |
| Fresh installed audit after migration | 0 | 0 | 5 | 0 | 5 |

Counts aggregate dependency entries/transitive paths, not independently confirmed
exploits. All prior critical/high advisories are absent from the fresh installed
audit; this is **not a clean audit, penetration test or exploit assessment**.

Historical selected findings included Astro AVIF-image RCE
([GHSA-26w7-cxv4-gfx2](https://github.com/advisories/GHSA-26w7-cxv4-gfx2)),
Node Host parsing ([GHSA-qh8j-hqjv-7m4x](https://github.com/advisories/GHSA-qh8j-hqjv-7m4x)),
Host-based SSRF ([GHSA-2pvr-wf23-7pc7](https://github.com/advisories/GHSA-2pvr-wf23-7pc7)),
Zod collection-memory exhaustion ([GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5))
and `define:vars` sanitization ([GHSA-j687-52p2-xcff](https://github.com/advisories/GHSA-j687-52p2-xcff)).
These are historical audit references, not current critical/high findings.

## Residual SVG-tooling gate

The remaining graph is `@astrojs/node → astro → svgo@4.1.0 → css-select@6.0.0 →
css-what@7.0.0`, plus SVGO's direct dependency on `css-what@7.0.0`. Three advisories
affect `css-what <8.1.0`:

| Advisory | Boundary requiring review |
| --- | --- |
| [GHSA-4x64-245j-54h4](https://github.com/advisories/GHSA-4x64-245j-54h4) | Structural-delimiter CSS injection |
| [GHSA-2xp8-p559-r942](https://github.com/advisories/GHSA-2xp8-p559-r942) | Deep-selector parse stack exhaustion |
| [GHSA-9j36-46c5-8qff](https://github.com/advisories/GHSA-9j36-46c5-8qff) | Deep-AST stringify stack exhaustion |

Source grep of application/public files and configuration found the static
[favicon](../public/favicon.svg), no application SVG/`astro:assets` imports or
explicit SVGO calls, and no runtime SVG upload feature. This limited source
inspection does **not** establish unreachability through framework/build paths
or resolve the advisories. Review those paths and actual deployment exposure.

Latest SVGO **4.1.0** supports `css-what ^7` and `css-select ^6`; no supported
upstream combination has been confirmed to clear these remaining findings.
Do not force an unsupported major override or accept the audit-suggested downgrade
to Astro **5.15.9** / adapter **10.0.1**, which reintroduces serious findings.
An explicit documented release decision is still required; do not call this fixed.

## Migration and local validation

- [src/content.config.ts](../src/content.config.ts) replaces the removed legacy
  configuration: `z` comes from `astro/zod`, `file` loads individual Pantry
  ingredients and `glob` loads Potions; public callers map entries to data.
- Zod 4's stricter UUID checks were preserved; invalid synthetic Linear fixtures
  were corrected, not production validation loosened.
- Recipe/remix no longer uses `define:vars`. JSON escapes `<` as literal
  `\u003c`; Skill fields use DOM value assignments rather than textarea HTML
  interpolation. Browser tests cover malicious-looking literal instructions and
  edit retention across add/remove.
- Legacy sync preflights **all** reviewed Skips before the first write, then
  rechecks during execution. An earlier-Create/later-stale-Skip regression
  confirms no writes when preflight fails; cross-session races remain possible.
- Publishing enforces an actual streaming **128 KiB** byte cap even with absent
  or deceptive Content-Length: overflow returns 413, malformed JSON 400.
  Five attempts/IP/minute now uses stale-key eviction and a **1,024-key** cap,
  failing closed with 429 for new IPs when full. Runtime `process.env` credentials
  and safe uncertain-outcome errors are retained.

Typecheck, **732 tests / 13 files**, production build and **all three browser
suites** passed using isolated Node **22.23.4** / npm **11.6.2** through
`npx --yes --package=node@22.23.4 --package=npm@11.6.2 --call "npm ..."`.
System Node remains **22.19**, below the minimum. These are mocked/local checks;
no Docker build, Coolify/deployment or live-provider acceptance was performed.
`npm ci` and `audit:security` (`npm audit --audit-level=high`) passed with the
locked dependency tree. That threshold permits the documented moderate findings
and must not be called a clean audit.

## Required follow-up before public launch

- [ ] Resolve the residual SVG-tooling gate through supported upstream fixes or
      verified compensating controls and an explicit release decision. Re-audit
      the installed graph; record remaining findings honestly.
- [ ] Review the migration on `feat/discovery-slack-security` before merging.
  Verify the actual Git/remote revision; do not auto-deploy an unverified
  major migration from `main`.
- [ ] Build/test the pinned Docker image and validate ingress/body/request limits,
      Host/error/image paths and private headers on a controlled non-production
      Coolify deployment before enabling work-account pilot access.

Provider OAuth distribution, live external-account verification, infrastructure
logging/retention and legal review are separate gates in [PILOT_CHECKLIST.md](PILOT_CHECKLIST.md).