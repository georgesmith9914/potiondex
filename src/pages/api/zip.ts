import type { APIRoute } from 'astro';
import JSZip from 'jszip';
import pantry from '../../data/pantry.json';
import { getAutomation, hostedPath } from '../../utils/automation-catalog';

const potionFiles = import.meta.glob('../../data/potions/*.json', { eager: true, import: 'default' });

export const GET: APIRoute = async ({ url }) => {
  const id = url.searchParams.get('id');
  const client = url.searchParams.get('client') ?? 'vscode';
  if (!id || !['vscode', 'claude', 'cursor', 'potiondex'].includes(client)) {
    return new Response(JSON.stringify({ error: 'Invalid setup package request' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  const entry = Object.entries(potionFiles).find(([path]) => path.endsWith(`/${id}.json`));
  if (!entry) {
    return new Response(JSON.stringify({ error: 'Potion not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  const hostedRoute = hostedPath(id);
  const automation = getAutomation(id);
  if (client === 'potiondex' && !hostedRoute) {
    return new Response(JSON.stringify({ error: 'This Potion has no hosted runtime adapter yet.' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  const recipe = entry[1] as {
    id: string; title: string; tagline: string; system_prompt: string; starter_prompt: string;
    slash_command?: string;
    skills?: Array<{ id: string; name: string; description: string; instructions: string }>;

    ingredients: Array<{ ingredient_id: string; allowed_tools: string[] }>;
  };

  const servers = Object.fromEntries(recipe.ingredients.map(({ ingredient_id }) => {
    const item = pantry.find((entry) => entry.id === ingredient_id);
    if (!item) return [ingredient_id, {}];
    return [ingredient_id, item.transport === 'http'
      ? { type: 'http', url: item.url }
      : { type: 'stdio', command: item.command, args: item.args, env: item.env }];
  }));
  const tools = [...new Set(recipe.ingredients.flatMap(({ ingredient_id, allowed_tools }) => allowed_tools.map((tool) => `${ingredient_id}/${tool}`)))];
  const zip = new JSZip();
  const slash = recipe.slash_command ?? recipe.id;
  const ingredients = recipe.ingredients.map(({ ingredient_id }) => pantry.find((item) => item.id === ingredient_id)).filter((item) => item !== undefined);
  const ingredientLines = ingredients.map((item) => `- ${item.emoji} ${item.name}: ${item.permission_badge}`).join('\n');
  const skillLines = (recipe.skills ?? []).map((skill) => `- ${skill.name}: ${skill.description}`).join('\n');
  const workflow = (recipe.skills ?? []).map((skill) => `## ${skill.name}\n\n${skill.instructions}`).join('\n\n');
  const hostedPermissions = automation?.permissions.map((permission) => `- ${permission}`).join('\n') ?? ingredientLines;
  const hostedSteps = `## PotionDex brewing desk setup\n1. Open ${hostedRoute} from this Potion.\n2. Connect your own ${automation?.sourceProvider} and ${automation?.destinationProvider} accounts using supported OAuth. The operator must configure provider apps; native MCP credentials are not automatically hosted credentials.\n3. Choose your ${automation?.sourceLabel} and ${automation?.destinationLabel}${automation?.dateMode === 'none' ? '. Latest ten messages carrying the chosen label at read time; no date filter.' : `, and the displayed date (default ${automation?.defaultDate}).`}${id === 'gmail-linear-tasks' ? ' Only STARRED or an actual user-defined Gmail label is eligible, never the whole INBOX. Literal subject titles (disclosed 200-character truncation or missing-subject fallback), factual headers and snippets only; no inferred tasks, dates or assignees. Gmail stays unchanged.' : id === 'hubspot-gmail-followup' ? ' Follow-ups read actual deals due at or before the chosen UTC date end; missing recipients are skipped, never fabricated.' : ''}\n4. Take a read-only peek. Review the exact proposed content, source IDs/links, destination and recipients, and Create/Skip outcomes. Previewing writes nothing.\n5. Approve that exact snapshot and destination within five minutes, then brew once. Changed accounts, selection or content require a fresh preview. No additional source records are fetched after approval. Duplicate evidence is rechecked before writes; lost Skip evidence requires fresh approval.\n6. Review actual created/skipped/failed counts. Gmail drafts are NEVER sent. Partial failures are not rolled back; check the destination before retrying uncertain writes. Every subsequent brew needs a fresh preview and approval.\n\n## Hosted permissions\n${hostedPermissions}\n\nTokens, selections and preview data are temporary, session-isolated server RAM, not browser storage. Disconnect, session expiry or process restart clears access. Clearing is not provider revocation, rollback or cancellation of an in-flight write. No private facts belong in analytics or the public Potion Belt.\n\nThis hosted option uses a dedicated provider API adapter, not a general MCP or Skill interpreter. The package includes the same native-client Agent, Prompt and Skill files. Follow WORKFLOW.md for this Potion's selection and output contract.`;
  const nativeNotes = automation ? `\n\n## Native compatibility — read before sign-in\nThese are configuration starting points, not automatic OAuth installers. Confirm the exact tools in your client, disable unapproved tools, and stop if any required capability is unavailable. Prompt/Skill restrictions do not narrow a token's grant. Native MCP hosts may retain credentials locally; hosted RAM-only retention does not describe native storage. Back up and merge existing config: legacy setup helpers overwrite matching files.\n\n- VS Code: .vscode/mcp.json uses the native servers key; .mcp.json remains the existing export. Merge into your trusted workspace without replacing unrelated servers. Resolve environment placeholders through secure local host settings; syntax varies by client.\n- Claude Desktop: add remote HTTP ingredients through Settings → Connectors using REMOTE-MCP.md, not a stdio-only config. Only local stdio ingredients are included in this package's claude_desktop_config.json. Claude Code can use the full .mcp.json and complete /mcp sign-in. Paste the complete starter-prompt.txt so the ordered procedure and allowed tools travel with the persona.\n- Cursor: merge .cursor/mcp.json, read the installed rule and WORKFLOW.md, and configure supported sign-in separately.\n${recipe.ingredients.some((item) => item.ingredient_id === 'slack') ? '- Slack: https://mcp.slack.com/mcp is Streamable HTTP, not SSE. No Dynamic Client Registration. The client must support a registered fixed Slack app identity and its OAuth flow (configured redirect/client credentials or supported PKCE). Only published/Marketplace or internal apps may use MCP; unlisted apps cannot. A URL-only config is insufficient. Use the official plugin/partner connector where supported, or configure your approved internal app in a compatible host. Do not assume every VS Code, Claude Desktop, Claude Code or Cursor build supports this. https://docs.slack.dev/ai/slack-mcp-server/ and https://docs.slack.dev/ai/slack-mcp-server/connect-to-harnesses\n' : ''}${recipe.ingredients.some((item) => item.ingredient_id === 'linear') ? '- Linear: https://mcp.linear.app/mcp is MCP, not api.linear.app/graphql. save_issue replaced create_issue/update_issue and can also update; this procedure only creates new issues. Choose only the selected team and required access on consent. Legacy read-only workflows should select read-only consent. https://linear.app/docs/mcp\n' : ''}${recipe.ingredients.some((item) => item.ingredient_id === 'github') ? '- GitHub: https://api.githubcopilot.com/mcp/ is the official remote MCP endpoint. OAuth needs client app support; otherwise use your host secure credential UI for minimum read-access authentication. search_pull_requests supports merged date qualifiers; pull_request_read verifies the actual merge timestamp; list_releases provides publication dates. https://github.com/github/github-mcp-server\n' : ''}${recipe.ingredients.some((item) => ['gmail', 'gmail-drafts', 'calendar-oauth'].includes(item.ingredient_id)) ? '- Google: Workspace MCP is a reviewed community project, not an official Google server. Install Python 3.10+ and uv (uvx on PATH), create a Google OAuth client, enable the chosen Gmail/Calendar API and configure consent/test users. Set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET locally; exported values are placeholders, never credentials. --tools gmail/calendar selects services; --read-only requests read-only grants and hides writes. Labels and drafting require the extended tier. Drafts use --permissions gmail:readonly+drafts with --disabled-tools send_gmail_message; --permissions is mutually exclusive with --tools/--read-only. Google compose authorization itself also permits sending: draft-only is a tool/workflow boundary. Local stdio is a fallback, not automatic OAuth 2.1; complete the documented local authentication flow. https://workspacemcp.com/quick-start and https://workspacemcp.com/docs\n' : ''}${recipe.ingredients.some((item) => item.ingredient_id === 'hubspot') ? '- HubSpot: https://mcp.hubspot.com is the official CRM MCP endpoint. Configure a custom connector and OAuth credentials/redirect with PKCE, or use a supported built-in connector. Tools vary by account/connector. Verified reads: discover_hubspot_schema, search_properties, search_crm_objects, get_crm_objects and tool_guidance. No list_associations tool is published in the current official reference: use supported read association inputs and stop if the actual recipient cannot be verified. https://developers.hubspot.com/docs/apps/developer-platform/build-apps/remote-mcp-server-tools\n' : ''}\n## Exact native tool allowlist\n${tools.map((tool) => `- ${tool}`).join('\n')}\n\n## Shared outcome, different execution\nVS Code uses the bundled procedural Skill, Cursor embeds it in the rule, and Claude receives it in the complete starter. WORKFLOW.md is identical in all packages. Hosted brewing runs provider APIs, not MCP or a Skill interpreter. Missing native tools/sign-in mean stop, not improvise.\n` : '';

  const providerPrerequisites = [
    recipe.ingredients.some((item) => item.ingredient_id === 'notion-work') ? 'Notion work ingredients use notion-search, notion-fetch and notion-create-pages from https://mcp.notion.com/mcp. Select and verify the parent explicitly; never allow the tool default to create a private/root page. https://developers.notion.com/guides/mcp/tools-pages' : '',
    id === 'gmail-linear-tasks' ? 'Gmail + Linear prerequisites: enable the Gmail API and Google OAuth consent/test users for the read-only Workspace MCP; configure the local Google credentials and authorize Linear read/write via https://mcp.linear.app/mcp. Confirm list_gmail_labels and search_gmail_messages(include_headers=true) expose actual label IDs and provided snippets; get_gmail_message_content(format=metadata) exposes headers only, not label membership. Older versions without header enrichment must stop. Choose STARRED or a verified user label and a Linear team. save_issue can update too: this Skill permits new reviewed issues only. Hosted operators need GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET and LINEAR_CLIENT_ID/LINEAR_CLIENT_SECRET, with callback URIs /api/private/oauth/callback?provider=gmail and /api/private/oauth/callback?provider=linear. Native Google environment names differ; do not copy credentials into chat or public files.' : '',
    ['gmail-asana-tasks', 'gmail-monday-items'].includes(id) ? 'Gmail read-only prerequisites: install uv/uvx and a supported Workspace MCP version; enable the Gmail API, configure Google OAuth consent/test users and secure local GOOGLE_OAUTH_CLIENT_ID/GOOGLE_OAUTH_CLIENT_SECRET settings. Confirm list_gmail_labels and search_gmail_messages(include_headers=true) expose actual label IDs and provided snippets; get_gmail_message_content(format=metadata) exposes headers only, not label membership. Older versions without header enrichment must stop. Choose only STARRED or an actual user-defined Gmail label; latest ten, no date filter. No bodies, inferred work, assignees, dates, deadlines, Gmail writes or automatic sends. Hosted Google OAuth is separate: GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET with /api/private/oauth/callback?provider=gmail. Native client credential retention is not hosted RAM-only retention.' : '',
    id === 'gmail-asana-tasks' ? 'Gmail + Asana prerequisites: use the official Streamable HTTP MCP https://mcp.asana.com/v2/mcp with a compatible OAuth client and any required registered MCP app/admin approval. Inspect tools/list: get_me, get_teams, get_projects, get_project, get_tasks, get_task, create_tasks (V2 has no asana_ prefix). OAuth selects one workspace; bind its workspace/team/project explicitly. MCP grants full available-tool access without narrow permission scopes; client tool restrictions do not narrow that grant. MCP tokens do not work with REST or automatically sign in to hosted PotionDex. Enumerate the complete selected project within 100 tasks, including completed tasks, with exact notes markers; no Premium search_tasks needed. create_tasks writes immediately: use one approved task per call with exact title, full notes and project atomically, or STOP without writing. Never create then patch. Missing schemas, pagination or exact content capability mean stop, not an API-mirror promise. Hosted operators separately need ASANA_CLIENT_ID/ASANA_CLIENT_SECRET and /api/private/oauth/callback?provider=asana. Sources: https://developers.asana.com/docs/using-asanas-mcp-server and https://developers.asana.com/docs/mcp-tools-reference .' : '',
    id === 'gmail-monday-items' ? 'Gmail + monday prerequisites: use the official platform Streamable HTTP MCP https://mcp.monday.com/mcp, not the apps-development server or a REST/GraphQL endpoint pasted as MCP. Complete supported OAuth; ask the admin to enable AI Connectors when blocked. Inspect tools/list for get_graphql_schema, get_type_details, all_monday_api, get_board_info and create_item. all_monday_api is broad and CAN mutate; this Skill permits bounded read queries ONLY, never mutations, and requires per-call client approvals. No provider-enforced restricted endpoint has been verified for this package; do not invent one or claim a narrow grant. These reads verify account ID/slug, active editable board, workspace, active group, existing LONG_TEXT column and complete 100-item duplicate evidence that narrow discovery tools may omit. create_item must accept explicit boardId, groupId, name and columnValues containing exact reviewed content plus marker atomically. No follow-up writes or default group/column. Stop if exact reads or atomic creation are unavailable. Full body max 2,000 characters; stop on overflow, never silently truncate. Subject is bounded to 200 characters with disclosure and name ends in [Gmail <GmailID>]. Hosted OAuth is separate: MONDAY_CLIENT_ID/MONDAY_CLIENT_SECRET and /api/private/oauth/callback?provider=monday. Sources: https://developer.monday.com/apps/docs/mcp-servers ; https://github.com/mondaycom/mcp ; https://support.monday.com/hc/en-us/articles/32364501317906-monday-MCP-available-tools-by-capacity .' : '',
  ].filter(Boolean).join('\n\n');
  const taskImportGuide = ['gmail-asana-tasks', 'gmail-monday-items'].includes(id)
    ? `\n\n## Reviewed Gmail task import\nOnly STARRED or an actual user-defined Gmail label is eligible, never the whole INBOX. Latest ten matching messages at read time; no date filter. Review the literal Subject title (disclosed 200-character truncation or missing-subject fallback), factual metadata and provided snippet. The exact date-independent marker is PotionDex ${id}: <GmailID>. Gmail stays unchanged; no inferred work, assignees, dates, deadlines or automatic sends.\n${id === 'gmail-asana-tasks' ? 'The hosted selection binds workspace:team:project; the full reviewed body is atomic task notes, never a follow-up write. Duplicate checks include completed project tasks.' : 'The hosted selection binds account:workspace:board:group:column. Select an active editable board, active group and existing LONG_TEXT column. Item title appends [Gmail <GmailID>]. Full content and marker are atomic in create_item; no follow-up writes. Body over 2,000 characters means stop, never silent truncation.'}\nComplete destination scans are bounded to 100 records; incomplete checks stop, even if a match appears early. Exact marker-line duplicates only. Recheck ALL reviewed Skips before any writes; lost evidence requires fresh preview and approval. Concurrent writers can still race; no atomic exactly-once promise. Native MCP is not an automatic API mirror: stop when tools cannot uphold the same constraints.\n`
    : '';
  const nativeSteps = `## ${client === 'vscode' ? 'VS Code' : client === 'claude' ? 'Claude Desktop / Claude Code' : 'Cursor'} setup\n1. Download the ZIP and read Native compatibility before changing configuration or signing in.\n2. Back up existing config. ${client === 'vscode' ? 'Merge .vscode/mcp.json into a trusted workspace; copy the .github Agent, Prompt and Skill folders, keeping WORKFLOW.md at the root. The legacy helper writes .mcp.json, not the native .vscode config.' : client === 'claude' ? 'Desktop: merge only local stdio entries from claude_desktop_config.json, and add HTTP ingredients via Connectors from REMOTE-MCP.md. Claude Code: merge the full .mcp.json and complete /mcp sign-in.' : 'Merge .cursor/mcp.json into a trusted workspace and install .cursor/rules plus WORKFLOW.md. Do not overwrite unrelated servers.'}\n3. Configure ingredient apps and secure local credentials as explained below; exported values are placeholders. Confirm compatible sign-in and exact allowlisted tools before brewing.\n4. ${client === 'vscode' ? `Reload VS Code, select the ${recipe.title} agent and run /${slash}.` : client === 'claude' ? 'Restart the client and paste the complete starter-prompt.txt, including persona, allowed tools and ordered procedure.' : 'Reload Cursor, open Agent mode with the installed rule and run starter-prompt.txt.'}\n5. Take a read-only preview and approve the exact output before every write. Missing tools or sign-in support mean stop, not improvise.\n\n${providerPrerequisites}`;
  const clientSteps = automation ? client === 'potiondex' ? hostedSteps + taskImportGuide : nativeSteps + taskImportGuide : client === 'potiondex'
    ? `## PotionDex brewing desk setup\n1. Open /private/linear-notion from this Potion.\n2. Gather your ingredients: connect your own Linear and Notion accounts through their OAuth screens.\n3. Pick a home from your authorized Notion pages.\n4. Peek at up to ten recent issues. Review their titles, statuses, and Create/Skip outcomes. Taking a peek creates no pages.\n5. Approve that exact preview and destination within five minutes, then brew once. Changing accounts or destination requires a fresh preview. No extra issues are fetched after approval; duplicates are checked again before writes.\n6. Review actual created/skipped counts. Connections stay ready for another brew during the temporary session; take a fresh preview and approve again. Partial failures are not rolled back. Check Notion before retrying.\n\nProvider tokens and your chosen destination stay only in isolated process-local server memory, with twenty minutes renewed after each brew. Issue snapshots last up to five minutes and are one-use. Disconnect, session expiry, or server restart clears access. No private issue data goes into browser storage. Clearing a session does not revoke a provider grant or undo an in-flight write.\n\nThis hosted option uses a dedicated Linear/Notion API adapter, not a general MCP or Skill interpreter. The package also contains native-client configuration, Agent, Prompt, and Skill files.`
    : client === 'vscode'
      ? `## VS Code with GitHub Copilot setup\n1. Open or create a folder you trust in VS Code. This folder is the workspace.\n2. Extract this entire ZIP directly into that folder.\n3. Windows: double-click setup-vscode.bat. macOS/Linux: open Terminal here and run sh setup-vscode.sh.\n4. Reload VS Code or run Developer: Reload Window.\n5. Open Copilot Chat and choose Agent mode.\n6. Select the ${recipe.title} agent from the Agent picker.\n7. When VS Code asks for MCP approval, approve only the ingredients below.\n8. Complete OAuth sign-in if a browser login opens.\n9. Type /${slash} and press Enter.\n\nThe ZIP contains .mcp.json, .github/agents/${recipe.id}.agent.md, .github/prompts/${slash}.prompt.md, and optional .github/skills/*/SKILL.md folders.`
      : client === 'claude'
        ? `## Claude Desktop setup\n1. Download and extract this ZIP.\n2. Open Claude Desktop.\n3. Open Settings > Developer > Edit Config.\n4. Add the mcpServers from claude_desktop_config.json under the existing mcpServers object; do not replace unrelated servers.\n5. Restart Claude completely.\n6. Approve sign-in in the browser if prompted.\n7. Open a new conversation and paste the starter prompt.`
        : `## Cursor setup\n1. Open or create a folder you trust in Cursor.\n2. Extract this ZIP into the workspace root. Keep the hidden .cursor paths.\n3. Restart Cursor or reload the window.\n4. Open Agent mode and confirm the MCP servers appear.\n5. Approve sign-in if a browser login appears.\n6. Paste the starter prompt and review every tool approval.`;

  const packageLabel = client === 'vscode' ? 'VS Code with GitHub Copilot' : client === 'claude' ? 'Claude' : client === 'cursor' ? 'Cursor' : 'PotionDex Runtime';
  const readme = `# Equip ${recipe.title}\n\nPotionDex setup package for ${packageLabel}.\n\n${recipe.tagline}\n\n## Before you start\n- Use a workspace or folder you trust.\n- Keep API keys and OAuth tokens out of chat and Git.\n- Native files run in your own client. The optional hosted preview temporarily holds authorized provider tokens in server RAM; it does not persist them.\n\n## Ingredients and permissions\n${ingredientLines}\n\n${skillLines ? `## Included Skills\n${skillLines}\n\n` : ''}${clientSteps}\n\n## Starter prompt\n${recipe.starter_prompt}\n\n## If setup fails\n- MCP not detected: reopen or reload the client.\n- Browser login missing: complete OAuth, then restart the client.\n- Missing environment variable: configure it on the server or MCP host.\n- Tool approval declined: the Potion stops before that ingredient runs.\n`;

  zip.file('README.md', readme);
  if (automation) {
    zip.file('README.md', `${readme}${nativeNotes}${client === 'potiondex' ? `\n\n${providerPrerequisites}` : ''}`);
    zip.file('WORKFLOW.md', `# ${recipe.title}\n\n${workflow}\n`);
    zip.file('REMOTE-MCP.md', `# Remote ingredients\n\nUse supported remote connectors and app/OAuth setup from README.md, not a stdio-only configuration.\n\n${ingredients.filter((item) => item.transport === 'http').map((item) => `- ${item.name}: ${item.url}`).join('\n')}\n`);
    for (const skill of recipe.skills ?? []) {
      zip.file(`.github/skills/${skill.id}/SKILL.md`, `---\nname: ${JSON.stringify(skill.name)}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.instructions}\n`);
    }
  }
  if (client === 'vscode' || client === 'potiondex') {
    const windowsInstaller = `param([string]$Workspace=(Get-Location).Path)
$source=(Split-Path -Parent $MyInvocation.MyCommand.Path)
New-Item -ItemType Directory -Force -Path (Join-Path $Workspace '.github') | Out-Null
Copy-Item (Join-Path $source '.mcp.json') (Join-Path $Workspace '.mcp.json') -Force
Copy-Item (Join-Path $source '.github\agents') (Join-Path $Workspace '.github') -Recurse -Force
Copy-Item (Join-Path $source '.github\prompts') (Join-Path $Workspace '.github') -Recurse -Force
if (Test-Path (Join-Path $source '.github\skills')) { Copy-Item (Join-Path $source '.github\skills') (Join-Path $Workspace '.github') -Recurse -Force }
Write-Host 'Potion installed! Reload VS Code, open Copilot Chat, and select ${recipe.title}.'
Write-Host 'Then run /${slash}.'
if (Get-Command code -ErrorAction SilentlyContinue) { code $Workspace }
`;
    zip.file('setup-vscode.ps1', windowsInstaller);
    zip.file('setup-vscode.bat', '@echo off\npowershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-vscode.ps1"\npause\n');
    zip.file('setup-vscode.sh', `#!/bin/sh
set -e
WORKSPACE="$(pwd)"
SOURCE="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
mkdir -p "$WORKSPACE/.github"
cp "$SOURCE/.mcp.json" "$WORKSPACE/.mcp.json"
cp -R "$SOURCE/.github/agents" "$SOURCE/.github/prompts" "$WORKSPACE/.github/"
if [ -d "$SOURCE/.github/skills" ]; then cp -R "$SOURCE/.github/skills" "$WORKSPACE/.github/"; fi
printf 'Potion installed! Reload VS Code, choose ${recipe.title}, then run /${slash}.\\n'
if command -v code >/dev/null 2>&1; then code "$WORKSPACE"; fi
`);
    zip.file('.mcp.json', JSON.stringify({ mcpServers: servers }, null, 2));
    if (automation) {
      const vscodeServers = Object.fromEntries(Object.entries(servers).map(([key, server]) => {
        const env = ingredients.find((item) => item.id === key)?.env;
        return [key, env ? { ...server, env: Object.fromEntries(Object.entries(env).map(([name, value]) => [name, value.replace(/\$\{([A-Z_]+)\}/g, '${env:$1}')])) } : server];
      }));
      zip.file('.vscode/mcp.json', JSON.stringify({ servers: vscodeServers }, null, 2));
    }
    zip.file(`.github/agents/${recipe.id}.agent.md`, `---\nname: ${JSON.stringify(recipe.title)}\ndescription: ${JSON.stringify(recipe.tagline)}\ntools:\n${tools.map((tool) => `  - ${tool}`).join('\n')}\n---\n\n${recipe.system_prompt}\n\n## Starter prompt\n\n${recipe.starter_prompt}\n`);
    zip.file(`.github/prompts/${slash}.prompt.md`, `---\nmode: agent\n---\n\n${recipe.starter_prompt}\n`);
    for (const skill of recipe.skills ?? []) {
      zip.file(`.github/skills/${skill.id}/SKILL.md`, `---\nname: ${JSON.stringify(skill.name)}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.instructions}\n`);
    }
  } else if (client === 'claude') {
    const desktopServers = automation ? Object.fromEntries(Object.entries(servers).filter(([key]) => ingredients.find((item) => item.id === key)?.transport === 'stdio')) : servers;
    zip.file('claude_desktop_config.json', JSON.stringify({ mcpServers: desktopServers }, null, 2));
    if (automation) zip.file('.mcp.json', JSON.stringify({ mcpServers: servers }, null, 2));
    zip.file('starter-prompt.txt', automation ? `${recipe.title}\n\n${recipe.system_prompt}\n\nAllowed tools only:\n${tools.join('\n')}\n\n${workflow}\n\n## Starter prompt\n${recipe.starter_prompt}\n` : `${recipe.title}\n\n${recipe.starter_prompt}\n`);
    zip.file('setup-claude.ps1', `param([string]$ConfigPath)
if (-not $ConfigPath) {
  if ($IsMacOS) { $ConfigPath = Join-Path $HOME 'Library/Application Support/Claude/claude_desktop_config.json' }
  elseif ($IsLinux) { $ConfigPath = Join-Path $HOME '.config/Claude/claude_desktop_config.json' }
  else { $ConfigPath = Join-Path $env:APPDATA 'Claude/claude_desktop_config.json' }
}
$source=(Split-Path -Parent $MyInvocation.MyCommand.Path)
$new=Get-Content (Join-Path $source 'claude_desktop_config.json') -Raw | ConvertFrom-Json
if (Test-Path $ConfigPath) { $existing=Get-Content $ConfigPath -Raw | ConvertFrom-Json } else { $existing=[ordered]@{} }
if (-not $existing.mcpServers) { $existing | Add-Member -NotePropertyName mcpServers -NotePropertyValue ([ordered]@{}) }
foreach ($property in $new.mcpServers.PSObject.Properties) { $existing.mcpServers | Add-Member -MemberType NoteProperty -Name $property.Name -Value $property.Value -Force }
New-Item -ItemType Directory -Force -Path (Split-Path $ConfigPath) | Out-Null
Copy-Item $ConfigPath "$ConfigPath.potiondex-backup" -Force -ErrorAction SilentlyContinue
$existing | ConvertTo-Json -Depth 20 | Set-Content -Encoding UTF8 $ConfigPath
Write-Host 'Potion MCP servers merged. Restart Claude Desktop, then use starter-prompt.txt.'
`);
  } else {
    zip.file('.cursor/mcp.json', JSON.stringify({ mcpServers: servers }, null, 2));
    zip.file(`.cursor/rules/${recipe.id}.mdc`, `---\ndescription: ${recipe.tagline}\nalwaysApply: true\n---\n\n${recipe.system_prompt}\n\n${automation ? `Allowed tools only:\n${tools.join('\n')}\n\n${workflow}\n\n` : ''}## Starter prompt\n${recipe.starter_prompt}\n`);
    zip.file('starter-prompt.txt', `${recipe.title}\n\n${recipe.starter_prompt}\n`);
    zip.file('setup-cursor.ps1', `param([string]$Workspace=(Get-Location).Path)
$source=(Split-Path -Parent $MyInvocation.MyCommand.Path)
New-Item -ItemType Directory -Force -Path (Join-Path $Workspace '.cursor\rules') | Out-Null
Copy-Item (Join-Path $source '.cursor\mcp.json') (Join-Path $Workspace '.cursor\mcp.json') -Force
Copy-Item (Join-Path $source '.cursor\rules') (Join-Path $Workspace '.cursor') -Recurse -Force
Write-Host 'Cursor files installed. Reload Cursor and run the starter prompt in Agent mode.'
`);
    zip.file('setup-cursor.bat', '@echo off\npowershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-cursor.ps1"\npause\n');
  }
  if (client === 'potiondex' && !automation) {
    zip.file('RUNTIME.txt', `PotionDex brewing desk — ${recipe.title}\n\nThis package includes native-client .mcp.json, Agent, Prompt, and Skill files.\nOpen /private/linear-notion for the dedicated hosted API prototype; it does not interpret arbitrary MCP or Skill files.\nConnect your own accounts, choose your authorized Notion destination, and take a read-only peek at the actual issues. Explicitly approve that exact one-use snapshot within five minutes before brewing. Only reviewed issues can be imported.\nThe browser holds an opaque session cookie; provider tokens and destination remain in temporary server RAM, with twenty minutes renewed after each brew. Every brew consumes its preview and requires fresh approval next time; connections stay ready until disconnect, session expiry, or server restart. Belt pinning stores only the public Potion ID. Clearing is not provider revocation or rollback.\n`);
  }

  if (client === 'potiondex' && automation) {
    zip.file('RUNTIME.txt', `PotionDex brewing desk — ${recipe.title}\n\nOpen ${hostedRoute}.\n\n${hostedSteps}${taskImportGuide}\n\n${workflow}\n`);
  }

  const bytes = await zip.generateAsync({ type: 'arraybuffer' });
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${recipe.id}-${client}-equip.zip"`,
    },
  });
};
