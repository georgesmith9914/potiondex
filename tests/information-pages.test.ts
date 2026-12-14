import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const layout = read('src/layouts/InformationLayout.astro');
const pages = Object.fromEntries(['privacy', 'terms', 'support'].map((route) => [route, read(`src/pages/${route}.astro`)]));

describe('public information page contracts', () => {
  it.each(['privacy', 'terms', 'support'])('%s is a real prerendered route using the shared layout', (route) => {
    expect(pages[route]).toContain("import InformationLayout from '../layouts/InformationLayout.astro'");
    expect(pages[route]).toContain('export const prerender = true');
    expect(pages[route]).toMatch(/<InformationLayout title="[^"]+" description="[^"]+">/);
    expect(layout).toContain(`href: '/${route}'`);
  });

  it('provides semantic navigation, a skip target, metadata and visible keyboard focus', () => {
    for (const fragment of ['<html lang="en">', 'name="viewport"', 'name="description"', 'href="#main-content"', 'id="main-content"', '<h1>{title}</h1>', '<article', '<footer', 'aria-current=', ':focus-visible', 'prefers-reduced-motion']) {
      expect(layout).toContain(fragment);
    }
    expect(layout).not.toContain('Layout.astro\';');
  });

  it('does not add analytics, remote fonts, provider calls or private session dependencies', () => {
    const source = layout + Object.values(pages).join('\n');
    expect(source).not.toMatch(/<script[^>]+src=["']https?:/);
    expect(source).not.toMatch(/fonts\.googleapis|fetch\(|process\.env|private-session|astro:content/);
  });

  it('discloses hosted TTLs, provider retention and disconnection limits without a zero-data claim', () => {
    for (const fragment of ['server RAM', '20 minutes', 'five minutes', 'Refresh tokens are not stored or used', 'Disconnect does not revoke provider grants', 'in flight', 'destination\'s permissions and retention', 'no hosted LLM calls', 'not disconnect', 'not a “no tracking anywhere” promise']) {
      expect(pages.privacy).toContain(fragment);
    }
  });

  it('discloses public analytics, hosting metadata, weather and public contributions', () => {
    for (const fragment of ['Umami', 'IP addresses', 'Open-Meteo', 'GitHub', 'client-address-based', 'retention period is claimed']) expect(pages.privacy).toContain(fragment);
  });

  it('offers narrowly scoped local clearing with accessible success/failure and no-JS fallback', () => {
    for (const fragment of ['potiondex-belt', 'potiondex-activity', 'potiondex-equipped-', 'localStorage.removeItem(key)', 'role="status"', '<noscript>', 'catch {', 'client setup checkmarks']) expect(pages.privacy).toContain(fragment);
    expect(pages.privacy).not.toContain('localStorage.clear(');
    expect(pages.privacy).not.toContain('sessionStorage.clear(');
  });

  it('keeps license, wider provider grants and informational pilot limits explicit', () => {
    for (const fragment of ['MIT license', 'not lawyer-approved', 'no background scheduler', 'no rollback', '10,000', '20,000', '20 shared', 'professional advice', 'Gmail compose permits sends']) expect(pages.terms).toContain(fragment);
  });

  it('uses public issues only for safe reports and invents no private reporting channel', () => {
    expect(pages.support).toContain('https://github.com/georgesmith9914/potiondex/issues');
    for (const fragment of ['Issues and attachments are public', 'No dedicated private security-reporting channel is verified', 'HAR/network exports', 'callback URLs/codes/state', 'private route is confirmed']) expect(pages.support).toContain(fragment);
    expect(layout + Object.values(pages).join('')).not.toMatch(/mailto:|security@|support@/);
  });

  it('leaves release acceptance explicitly unverified rather than treating docs as evidence', () => {
    const checklist = read('docs/PILOT_CHECKLIST.md');
    expect(checklist).toContain('All boxes start unchecked');
    expect(checklist).toContain('account A and account B');
    expect(checklist).toContain('Deployed ≠ configured ≠ authenticated and tested');
    expect(checklist).toContain('Restart that controlled Node process');
    expect(checklist).not.toContain('- [x]');
  });
});