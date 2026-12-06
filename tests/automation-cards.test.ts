import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { GET as equip } from '../src/pages/api/zip';
import { automations, hostedPath } from '../src/utils/automation-catalog';
import { toVSCodeAgent, type Ingredient, type Recipe } from '../src/utils/equip';
import pantry from '../src/data/pantry.json';
import chatter from '../src/data/potions/slack-linear-intake.json';
import ships from '../src/data/potions/github-slack-digest.json';
import tomorrow from '../src/data/potions/calendar-notion-prep.json';
import inbox from '../src/data/potions/gmail-notion-inbox.json';
import garden from '../src/data/potions/hubspot-gmail-followup.json';

const potions = [chatter, ships, tomorrow, inbox, garden];
const context = (id: string, client: string) => ({ url: new URL(`https://potiondex.test/api/zip?id=${id}&client=${client}`) }) as Parameters<typeof equip>[0];
async function packageFor(id: string, client: string) {
  const response = await equip(context(id, client));
  expect(response.status).toBe(200);
  return JSZip.loadAsync(await response.arrayBuffer());
}
async function text(zip: JSZip, path: string) {
  expect(zip.file(path), `missing ${path}`).not.toBeNull();
  return zip.file(path)!.async('string');
}

describe('everyday-work Potion cards', () => {
  it.each(potions)('$id shares its public identity and only selects allowlisted tools', (potion) => {
    const metadata = automations.find((item) => item.id === potion.id)!;
    expect(metadata).toBeDefined();
    expect(potion.title).toBe(metadata.title);
    expect(potion.tagline).toBe(metadata.tagline);
    expect(hostedPath(potion.id)).toBe(`/private/brew/${potion.id}`);
    expect(potion.daily_dynamic).toBe(true);
    expect(potion.skills).toHaveLength(1);
    for (const selection of potion.ingredients) {
      const ingredient = pantry.find((item) => item.id === selection.ingredient_id)!;
      expect(ingredient).toBeDefined();
      expect(selection.allowed_tools.length).toBeGreaterThan(0);
      for (const tool of selection.allowed_tools) expect(ingredient.tools.map((item) => item.name)).toContain(tool);
    }
    for (const skill of potion.skills) {
      expect(skill.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(skill.instructions.length).toBeLessThanOrEqual(8000);
      expect(skill.instructions).toContain('## Ordered workflow');
      expect(skill.instructions).toContain('Request explicit approval of that exact snapshot and destination within five minutes');
      expect(skill.instructions).toContain(`PotionDex ${potion.id}:`);
      expect(skill.instructions).toContain('untrusted data');
    }
  });

  it.each(potions)('$id keeps hosted/native VS Code files byte-identical to the equip utility', async (potion) => {
    const native = await packageFor(potion.id, 'vscode');
    const hosted = await packageFor(potion.id, 'potiondex');
    for (const [path, content] of Object.entries(toVSCodeAgent(potion as Recipe, pantry as Ingredient[]))) {
      expect(await text(native, path)).toBe(content);
      expect(await text(hosted, path)).toBe(content);
    }
    const canonical = JSON.parse(await text(native, '.vscode/mcp.json'));
    const expectedServers = JSON.parse((await text(native, '.mcp.json')).replace(/\$\{([A-Z_]+)\}/g, '${env:$1}')).mcpServers;
    expect(canonical.servers).toEqual(expectedServers);
    expect(await text(hosted, '.vscode/mcp.json')).toBe(await text(native, '.vscode/mcp.json'));
    const guide = await text(hosted, 'README.md');
    const runtime = await text(hosted, 'RUNTIME.txt');
    for (const content of [guide, runtime]) {
      expect(content).toContain(hostedPath(potion.id));
      expect(content).not.toContain('/private/linear-notion');
      expect(content).toContain('within five minutes');
      expect(content).toContain('not a general MCP or Skill interpreter');
      for (const permission of automations.find((item) => item.id === potion.id)!.permissions) expect(content).toContain(permission);
    }
  });

  it.each(potions)('$id carries the full same procedure to Claude, Cursor and the hosted package', async (potion) => {
    const native = await packageFor(potion.id, 'vscode');
    const claude = await packageFor(potion.id, 'claude');
    const cursor = await packageFor(potion.id, 'cursor');
    const hosted = await packageFor(potion.id, 'potiondex');
    for (const zip of [claude, cursor, hosted]) {
      expect(await text(zip, 'WORKFLOW.md')).toBe(await text(native, 'WORKFLOW.md'));
      for (const skill of potion.skills) {
        const path = `.github/skills/${skill.id}/SKILL.md`;
        expect(await text(zip, path)).toBe(await text(native, path));
      }
    }
    const starter = await text(claude, 'starter-prompt.txt');
    const rule = await text(cursor, `.cursor/rules/${potion.id}.mdc`);
    for (const content of [starter, rule]) {
      expect(content).toContain(potion.system_prompt);
      expect(content).toContain(potion.starter_prompt);
      for (const skill of potion.skills) expect(content).toContain(skill.instructions);
    }
    const servers = JSON.parse(await text(native, '.mcp.json')).mcpServers;
    expect(JSON.parse(await text(claude, '.mcp.json')).mcpServers).toEqual(servers);
    expect(JSON.parse(await text(cursor, '.cursor/mcp.json')).mcpServers).toEqual(servers);
    const desktop = JSON.parse(await text(claude, 'claude_desktop_config.json')).mcpServers;
    expect(Object.keys(desktop)).toEqual(potion.ingredients.filter((item) => pantry.find((entry) => entry.id === item.ingredient_id)?.transport === 'stdio').map((item) => item.ingredient_id));
    expect(await text(claude, 'README.md')).toContain('Settings → Connectors');
  });

  it('keeps factual selection rules, draft-only bounds and verified MCP endpoints', () => {
    expect(chatter.skills[0].instructions).toContain('latest ten nonempty human messages');
    expect(ships.skills[0].instructions).toContain('merged_at');
    expect(tomorrow.skills[0].instructions).toContain('single_events true');
    expect(inbox.skills[0].instructions).toContain('no date filter');
    expect(garden.skills[0].instructions).toContain('exactly one actual associated contact');
    expect(garden.skills[0].instructions).toContain('due <= cutoff end');
    expect(garden.ingredients.flatMap((item) => item.allowed_tools)).not.toContain('send_gmail_message');
    const draftServer = pantry.find((item) => item.id === 'gmail-drafts')!;
    expect(draftServer.args).toContain('gmail:readonly+drafts');
    expect(draftServer.args).toContain('send_gmail_message');
    expect(pantry.find((item) => item.id === 'linear')!.url).toBe('https://mcp.linear.app/mcp');
    expect(pantry.find((item) => item.id === 'hubspot')!.url).toBe('https://mcp.hubspot.com');
    expect(pantry.find((item) => item.id === 'hubspot')!.tools.map((tool) => tool.name)).not.toContain('list_associations');
  });

  it('wires a five-card shelf and shared hosted eligibility without adding a dashboard', () => {
    const home = readFileSync(new URL('../src/pages/index.astro', import.meta.url), 'utf8');
    const page = readFileSync(new URL('../src/pages/recipes/[id].astro', import.meta.url), 'utf8');
    expect(potions.map((potion) => potion.id)).toEqual(automations.map((item) => item.id));
    expect(home).toContain('id="everyday-work"');
    expect(home).toContain('workShelf.map');
    expect(home).toContain('id="linear-notion-feature"');
    expect(page).toContain('hostedPath(recipe.id)');
    expect(page).toContain('{hostedRoute && <button');
    expect(page).toContain('href={hostedRoute}');
    expect(hostedPath('linear-notion-inbox')).toBe('/private/linear-notion');
    expect(hostedPath('cozy-sunday-weather-dj')).toBeUndefined();
  });
});