import type { APIRoute } from 'astro';
import JSZip from 'jszip';
import pantry from '../../data/pantry.json';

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

  const clientSteps = client === 'potiondex'
    ? `## PotionDex Runtime setup\n1. Open the private runtime page in this Potion.\n2. Connect Linear and Notion with their OAuth screens.\n3. Confirm the Notion destination page configured by the server.\n4. Run the approved sync once; access cookies expire after ten minutes.\n5. The package still contains identical .mcp.json, Agent, Prompt, and Skill files for your own native client.`
    : client === 'vscode'
      ? `## VS Code with GitHub Copilot setup\n1. Open or create a folder you trust in VS Code. This folder is the workspace.\n2. Extract this entire ZIP directly into that folder.\n3. Windows: double-click setup-vscode.bat. macOS/Linux: open Terminal here and run sh setup-vscode.sh.\n4. Reload VS Code or run Developer: Reload Window.\n5. Open Copilot Chat and choose Agent mode.\n6. Select the ${recipe.title} agent from the Agent picker.\n7. When VS Code asks for MCP approval, approve only the ingredients below.\n8. Complete OAuth sign-in if a browser login opens.\n9. Type /${slash} and press Enter.\n\nThe ZIP contains .mcp.json, .github/agents/${recipe.id}.agent.md, .github/prompts/${slash}.prompt.md, and optional .github/skills/*/SKILL.md folders.`
      : client === 'claude'
        ? `## Claude Desktop setup\n1. Download and extract this ZIP.\n2. Open Claude Desktop.\n3. Open Settings > Developer > Edit Config.\n4. Add the mcpServers from claude_desktop_config.json under the existing mcpServers object; do not replace unrelated servers.\n5. Restart Claude completely.\n6. Approve sign-in in the browser if prompted.\n7. Open a new conversation and paste the starter prompt.`
        : `## Cursor setup\n1. Open or create a folder you trust in Cursor.\n2. Extract this ZIP into the workspace root. Keep the hidden .cursor paths.\n3. Restart Cursor or reload the window.\n4. Open Agent mode and confirm the MCP servers appear.\n5. Approve sign-in if a browser login appears.\n6. Paste the starter prompt and review every tool approval.`;

  const packageLabel = client === 'vscode' ? 'VS Code with GitHub Copilot' : client === 'claude' ? 'Claude' : client === 'cursor' ? 'Cursor' : 'PotionDex Runtime';
  const readme = `# Equip ${recipe.title}\n\nPotionDex setup package for ${packageLabel}.\n\n${recipe.tagline}\n\n## Before you start\n- Use a workspace or folder you trust.\n- Keep API keys and OAuth tokens out of chat and Git.\n- The files are local configuration; PotionDex does not run or store private credentials.\n\n## Ingredients and permissions\n${ingredientLines}\n\n${skillLines ? `## Included Skills\n${skillLines}\n\n` : ''}${clientSteps}\n\n## Starter prompt\n${recipe.starter_prompt}\n\n## If setup fails\n- MCP not detected: reopen or reload the client.\n- Browser login missing: complete OAuth, then restart the client.\n- Missing environment variable: configure it on the server or MCP host.\n- Tool approval declined: the Potion stops before that ingredient runs.\n`;

  zip.file('README.md', readme);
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
    zip.file(`.github/agents/${recipe.id}.agent.md`, `---\nname: ${JSON.stringify(recipe.title)}\ndescription: ${JSON.stringify(recipe.tagline)}\ntools:\n${tools.map((tool) => `  - ${tool}`).join('\n')}\n---\n\n${recipe.system_prompt}\n\n## Starter prompt\n\n${recipe.starter_prompt}\n`);
    zip.file(`.github/prompts/${slash}.prompt.md`, `---\nmode: agent\n---\n\n${recipe.starter_prompt}\n`);
    for (const skill of recipe.skills ?? []) {
      zip.file(`.github/skills/${skill.id}/SKILL.md`, `---\nname: ${JSON.stringify(skill.name)}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.instructions}\n`);
    }
  } else if (client === 'claude') {
    zip.file('claude_desktop_config.json', JSON.stringify({ mcpServers: servers }, null, 2));
    zip.file('starter-prompt.txt', `${recipe.title}\n\n${recipe.starter_prompt}\n`);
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
    zip.file(`.cursor/rules/${recipe.id}.mdc`, `---\ndescription: ${recipe.tagline}\nalwaysApply: true\n---\n\n${recipe.system_prompt}\n\n## Starter prompt\n${recipe.starter_prompt}\n`);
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
  if (client === 'potiondex') {
    zip.file('RUNTIME.txt', `PotionDex Runtime\n\nThis package preserves the same .mcp.json, Agent, Prompt, and Skill files.\nOpen /private/linear-notion for the hosted OAuth prototype.\nThe runtime uses short-lived browser cookies and never persists user access tokens.\n`);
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
