import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { GET as equip } from '../src/pages/api/zip';
import potion from '../src/data/potions/linear-notion-inbox.json';

const context = (id: string, client: string) => ({ url: new URL(`https://potiondex.test/api/zip?id=${id}&client=${client}`) }) as Parameters<typeof equip>[0];

describe('shared Little Wins identity', () => {
  it('exports identical native configuration, persona, starter, and Skills with the hosted option', async () => {
    const nativeResponse = await equip(context(potion.id, 'vscode'));
    const hostedResponse = await equip(context(potion.id, 'potiondex'));
    expect(nativeResponse.status).toBe(200);
    expect(hostedResponse.status).toBe(200);
    const native = await JSZip.loadAsync(await nativeResponse.arrayBuffer());
    const hosted = await JSZip.loadAsync(await hostedResponse.arrayBuffer());
    for (const path of ['.mcp.json', `.github/agents/${potion.id}.agent.md`, `.github/prompts/${potion.slash_command}.prompt.md`, `.github/skills/${potion.skills[0].id}/SKILL.md`]) {
      expect(await hosted.file(path)!.async('string')).toBe(await native.file(path)!.async('string'));
    }
    const agent = await native.file(`.github/agents/${potion.id}.agent.md`)!.async('string');
    expect(agent).toContain(potion.title);
    expect(agent).toContain(potion.starter_prompt);
    const skill = await native.file(`.github/skills/${potion.skills[0].id}/SKILL.md`)!.async('string');
    expect(skill).toContain('Request explicit approval of that exact snapshot and destination');
    const guide = await hosted.file('README.md')!.async('string');
    expect(guide).toContain('Taking a peek creates no pages');
    expect(guide).toContain('within five minutes');
    expect(guide).toContain('not a general MCP or Skill interpreter');
  });

  it('does not imply other Potions have hosted adapters', async () => {
    expect((await equip(context('cozy-sunday-weather-dj', 'potiondex'))).status).toBe(400);
  });
});