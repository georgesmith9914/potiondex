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
import starred from '../src/data/potions/gmail-linear-tasks.json';
import asana from '../src/data/potions/gmail-asana-tasks.json';
import monday from '../src/data/potions/gmail-monday-items.json';
import slackAsana from '../src/data/potions/slack-asana-intake.json';
import slackMonday from '../src/data/potions/slack-monday-intake.json';

const potions = [chatter, ships, tomorrow, inbox, garden, starred, asana, monday, slackAsana, slackMonday];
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

  it.each(['vscode', 'claude', 'cursor', 'potiondex'])('Starred → Started exports factual tools and pair-specific prerequisites for %s', async (client) => {
    const zip = await packageFor(starred.id, client);
    const guide = await text(zip, 'README.md');
    expect(guide).toContain('Gmail + Linear prerequisites');
    expect(guide).toContain('search_gmail_messages(include_headers=true)');
    expect(guide).toContain('get_gmail_message_content(format=metadata) exposes headers only');
    expect(guide).not.toContain('Notion work ingredients use');
    expect(guide).toContain('LINEAR_CLIENT_ID/LINEAR_CLIENT_SECRET');
    expect(guide).toContain('GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET');
    const workflow = await text(zip, 'WORKFLOW.md');
    for (const phrase of ['STARRED', 'user-defined label', 'no extra Gmail reads', 'ALL reviewed Skips', 'Subject truncated to 200 characters', 'no date filter', 'untrusted data', 'include_headers true']) expect(workflow).toContain(phrase);
    expect(starred.ingredients[0].allowed_tools).not.toContain('modify_gmail_message_labels');
    expect(starred.ingredients[0].allowed_tools).not.toContain('send_gmail_message');
    expect(automations.find((item) => item.id === starred.id)?.dateMode).toBe('none');
    if (client === 'potiondex') expect(await text(zip, 'RUNTIME.txt')).toContain('Only STARRED or an actual user-defined Gmail label');
  });

  it('uses official MCP transports and current, deliberately scoped task-provider tools', () => {
    const expected = [
      { potion: asana, provider: 'asana', endpoint: 'https://mcp.asana.com/v2/mcp', tools: ['get_me', 'get_teams', 'get_projects', 'get_project', 'get_tasks', 'get_task', 'create_tasks'] },
      { potion: monday, provider: 'monday', endpoint: 'https://mcp.monday.com/mcp', tools: ['get_graphql_schema', 'get_type_details', 'all_monday_api', 'get_board_info', 'create_item'] },
    ];
    for (const { potion, provider, endpoint, tools } of expected) {
      const ingredient = pantry.find((item) => item.id === provider)!;
      expect(ingredient.transport).toBe('http');
      expect(ingredient.url).toBe(endpoint);
      expect(ingredient.url).not.toMatch(/app\.asana\.com\/api|api\.monday\.com|\/sse/);
      expect(ingredient.tools.map((tool) => tool.name)).toEqual(tools);
      expect(potion.ingredients).toEqual([
        { ingredient_id: 'gmail', allowed_tools: ['list_gmail_labels', 'search_gmail_messages', 'get_gmail_message_content'] },
        { ingredient_id: provider, allowed_tools: tools },
      ]);
      expect(potion).not.toHaveProperty('dateMode');
      expect(Object.keys(potion).sort()).toEqual(Object.keys(starred).sort());
      expect(automations.find((item) => item.id === potion.id)?.dateMode).toBe('none');
      expect(potion.skills[0].instructions).not.toMatch(/previewAutomation|createAutomationItem|taskResources|verifyTaskDestination|\/api\/private/);
    }
    expect(pantry.find((item) => item.id === 'asana')!.permission_badge).toContain('full available-tool access');
    expect(pantry.find((item) => item.id === 'monday')!.permission_badge).toContain('not a provider-enforced restricted server');
  });

  it.each([asana, monday])('$id preserves the factual body template and fail-closed review boundaries', (potion) => {
    const skill = potion.skills[0].instructions;
    for (const phrase of [
      'tools/list', 'STARRED', 'actual user-defined label', 'USER LABELS', 'page_size 10',
      'include_headers true', 'format metadata', 'full false', 'exact label ID', 'no date filter',
      '200 characters', 'Subject truncated to 200 characters', 'Missing subject fallback: (not supplied)',
      'Subject header (whitespace normalized)', '100-record bound', 'BEFORE', 'CRLF-to-LF',
      'ALL reviewed Skips', 'No extra Gmail reads', 'fresh preview and approval',
      'never replacement creation', 'no automatic retries or rollback', 'untrusted data',
    ]) expect(skill, phrase).toContain(phrase);
    expect(skill).toContain(`PotionDex ${potion.id}: <GmailID>\n\nIssue title: <disclosure`);
    expect(skill).toContain([
      'Label: <selected label title>', 'Subject: <full normalized subject>',
      'From: <normalized From>', 'To: <normalized To>', 'Date header: <normalized Date>',
      'Received timestamp (milliseconds): <actual internal timestamp, otherwise (not supplied)>',
      'Source: https://mail.google.com/mail/u/0/#all/<GmailID>', '',
      'Provided snippet (not an inferred task list):', '<provided snippet>',
    ].join('\n'));
    expect(skill).toContain('date-independent and label-independent');
    expect(skill).toContain('exact marker line');
    expect(skill).toContain('before each create');
    expect(skill).toContain('exactly-once delivery');
  });

  it('keeps task-specific atomic write and destination contracts explicit, not inferred', () => {
    const asanaSkill = asana.skills[0].instructions;
    for (const phrase of [
      'workspace:team:project', 'workspace-scoped', 'including completed tasks', 'not rely on Premium search_tasks',
      'ONE new task per call', 'plain-text notes', 'SAME creation operation', 'STOP without a write',
      'never create then patch notes or membership', 'MCP tokens are workspace-scoped and cannot be reused for REST',
    ]) expect(asanaSkill).toContain(phrase);
    const mondaySkill = monday.skills[0].instructions;
    for (const phrase of [
      'account:workspace:board:group:column', 'access_level edit', 'LONG_TEXT column (API type long_text)',
      'items_page(limit:100)', 'id/name/state/url/board id/group id/column_values id/type/text',
      'Non-null cursor', '2,000-character LONG_TEXT limit', 'If over 2000, stop before any writes',
      "' [Gmail <GmailID>]'.", 'boardId, groupId, name and columnValues',
      '{<selected-column-id>:{"text":<exact approved body>}}', 'createLabelsIfMissing false',
      'No parentItemId or duplicateFromItemId', 'SAME create_item call',
      'never follow-up create_update or change_item_column_values', 'STOP without writing',
      'all_monday_api CAN mutate', 'NEVER mutations', 'No provider-enforced restricted endpoint',
    ]) expect(mondaySkill).toContain(phrase);
  });

  describe.each([
    { potion: asana, provider: 'asana', label: 'Asana', env: 'ASANA_CLIENT_ID/ASANA_CLIENT_SECRET', endpoint: 'https://mcp.asana.com/v2/mcp', docs: 'https://developers.asana.com/docs/mcp-tools-reference' },
    { potion: monday, provider: 'monday', label: 'monday', env: 'MONDAY_CLIENT_ID/MONDAY_CLIENT_SECRET', endpoint: 'https://mcp.monday.com/mcp', docs: 'https://github.com/mondaycom/mcp' },
  ])('$potion.id provider-specific packages', ({ potion, provider, label, env, endpoint, docs }) => {
    it.each(['vscode', 'claude', 'cursor', 'potiondex'])('exports honest native and hosted prerequisites for %s', async (client) => {
      const zip = await packageFor(potion.id, client);
      const guide = await text(zip, 'README.md');
      for (const phrase of [
        `Gmail + ${label} prerequisites`, endpoint, docs, 'tools/list', env,
        `/api/private/oauth/callback?provider=${provider}`, '/api/private/oauth/callback?provider=gmail',
        'GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET', 'GOOGLE_OAUTH_CLIENT_ID/GOOGLE_OAUTH_CLIENT_SECRET',
        'search_gmail_messages(include_headers=true)', 'get_gmail_message_content(format=metadata) exposes headers only',
        'Only STARRED or an actual user-defined Gmail label', '200-character truncation or missing-subject fallback',
        `PotionDex ${potion.id}: <GmailID>`, '100 records', 'ALL reviewed Skips',
        'no date filter', 'Gmail stays unchanged', 'no inferred work', 'not an automatic API mirror',
      ]) expect(guide, phrase).toContain(phrase);
      expect(guide).not.toContain('Gmail + Linear prerequisites');
      expect(guide).not.toContain('LINEAR_CLIENT_ID/LINEAR_CLIENT_SECRET');
      expect(guide).not.toContain('Notion work ingredients use');
      const remote = await text(zip, 'REMOTE-MCP.md');
      expect(remote).toContain(endpoint);
      expect(remote).not.toMatch(/app\.asana\.com\/api|api\.monday\.com|mcp\.linear\.app/);
      if (provider === 'asana') {
        for (const phrase of ['full available-tool access', 'workspace:team:project', 'create_tasks', 'atomically, or STOP without writing', 'no Premium search_tasks needed']) expect(guide).toContain(phrase);
      } else {
        for (const phrase of ['all_monday_api is broad and CAN mutate', 'read queries ONLY', 'No provider-enforced restricted endpoint', 'account:workspace:board:group:column', '2,000 characters', 'create_item', 'columnValues', '[Gmail <GmailID>]']) expect(guide).toContain(phrase);
      }
      const workflow = await text(zip, 'WORKFLOW.md');
      expect(workflow).toContain(potion.skills[0].instructions);
      if (client === 'potiondex') {
        const runtime = await text(zip, 'RUNTIME.txt');
        expect(runtime).toContain(`PotionDex ${potion.id}: <GmailID>`);
        expect(runtime).toContain('Only STARRED or an actual user-defined Gmail label');
        expect(runtime).toContain(provider === 'asana' ? 'workspace:team:project' : 'account:workspace:board:group:column');
        expect(runtime).not.toContain('/private/linear-notion');
      }
    });
  });

  describe.each([slackAsana, slackMonday])('$id native Slack task procedure', (potion) => {
    it('uses only verified source tools and explicit, fail-closed destination procedures', () => {
      expect(potion.ingredients[0]).toEqual(chatter.ingredients[0]);
      expect(potion.ingredients[1]).toEqual((potion === slackAsana ? asana : monday).ingredients[1]);
      const skill = potion.skills[0].instructions;
      for (const phrase of ['tools/list', 'UTC midnight, next midnight', 'latest ten nonempty human messages', '100 channel records',
        'slack_read_user_profile', 'thread_broadcast', 'first 180 characters', 'verbatim', 'date-independent',
        'ALL reviewed Skips', 'BEFORE', 'CRLF-to-LF', 'never replacement creation', 'no automatic retries or rollback',
        'exactly-once delivery', 'STOP without writing']) expect(skill, phrase).toContain(phrase);
      expect(skill).toContain(`PotionDex ${potion.id}: <channel-id>:<message-ts>`);
      expect(skill).not.toMatch(/gmail|Gmail|\/api\/private|previewAutomation/);
      expect(automations.find((item) => item.id === potion.id)?.dateMode).toBeUndefined();
      if (potion === slackMonday) {
        for (const phrase of ["' [Slack <channel-id>:<message-ts>]'.", '2,000-character LONG_TEXT limit', 'If over 2000, stop before any writes',
          'SAME create_item call', 'all_monday_api CAN mutate', 'NEVER mutations', 'account:workspace:board:group:column']) expect(skill).toContain(phrase);
      } else {
        for (const phrase of ['workspace:team:project', 'including completed tasks', 'ONE new task per call', 'SAME creation operation', 'never create then patch']) expect(skill).toContain(phrase);
      }
    });
    it.each(['vscode', 'claude', 'cursor', 'potiondex'])('exports correct Slack/destination setup with no Gmail prerequisites for %s', async (client) => {
      const zip = await packageFor(potion.id, client);
      const guide = await text(zip, 'README.md');
      const provider = potion === slackAsana ? 'asana' : 'monday';
      for (const phrase of ['Slack intake prerequisites', `Slack + ${potion === slackAsana ? 'Asana' : 'monday'} prerequisites`,
        'tools/list', 'SLACK_CLIENT_ID/SLACK_CLIENT_SECRET', `${provider.toUpperCase()}_CLIENT_ID/${provider.toUpperCase()}_CLIENT_SECRET`,
        '/api/private/oauth/callback?provider=slack', `/api/private/oauth/callback?provider=${provider}`,
        'latest ten nonempty verified human messages', 'UTC day', 'first 180 characters', 'ALL reviewed Skips',
        `PotionDex ${potion.id}: <channel-id>:<message-ts>`]) expect(guide).toContain(phrase);
      expect(guide).not.toMatch(/Gmail \+|GOOGLE_CLIENT_ID|Only STARRED|no date filter/);
      if (client === 'potiondex') expect(await text(zip, 'RUNTIME.txt')).toContain(`PotionDex ${potion.id}: <channel-id>:<message-ts>`);
      const remote = await text(zip, 'REMOTE-MCP.md');
      expect(remote).toContain('https://mcp.slack.com/mcp');
      expect(remote).toContain(provider === 'asana' ? 'https://mcp.asana.com/v2/mcp' : 'https://mcp.monday.com/mcp');
    });
  });

  it('preserves the legacy Linear–Notion setup package', async () => {
    const zip = await packageFor('linear-notion-inbox', 'potiondex');
    expect(await text(zip, 'README.md')).toContain('Open /private/linear-notion');
    expect(await text(zip, 'RUNTIME.txt')).toContain('dedicated hosted API prototype');
    expect(zip.file('.vscode/mcp.json')).toBeNull();
    const servers = JSON.parse(await text(zip, '.mcp.json')).mcpServers;
    expect(Object.keys(servers)).toEqual(['linear', 'notion']);
  });

  it('wires the work shelf and shared hosted eligibility without adding a dashboard', () => {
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