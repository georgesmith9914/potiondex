export type Ingredient = {
  id: string;
  name: string;
  transport: 'http' | 'stdio';
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
};

export type Recipe = {
  id: string;
  title: string;
  tagline: string;
  system_prompt: string;
  starter_prompt: string;
  ingredients: Array<{ ingredient_id: string; allowed_tools: string[] }>;
  slash_command?: string;
  skills?: Array<{ id: string; name: string; description: string; instructions: string }>;
};

function buildServers(recipe: Recipe, pantry: Ingredient[]) {
  return Object.fromEntries(recipe.ingredients.map(({ ingredient_id }) => {
    const item = pantry.find((entry) => entry.id === ingredient_id);
    if (!item) return [ingredient_id, {}];
    return [ingredient_id, item.transport === 'http'
      ? { type: 'http', url: item.url }
      : { type: 'stdio', command: item.command, args: item.args, env: item.env }];
  }));
}

function yamlScalar(value: string) {
  return JSON.stringify(value);
}

export function toVSCodeAgent(recipe: Recipe, pantry: Ingredient[]) {
  const mcpServers = buildServers(recipe, pantry);
  const tools = [...new Set(recipe.ingredients.flatMap(({ ingredient_id, allowed_tools }) =>
    allowed_tools.map((tool) => `${ingredient_id}/${tool}`)
  ))];

  const agentMarkdown = `---
name: ${yamlScalar(recipe.title)}
description: ${yamlScalar(recipe.tagline)}
tools:
${tools.map((tool) => `  - ${tool}`).join('\n')}
---

${recipe.system_prompt}

## Starter prompt

${recipe.starter_prompt}
`;

  const promptMarkdown = `---\nmode: agent\n---\n\n${recipe.starter_prompt}\n`;
  const slashCommand = recipe.slash_command ?? recipe.id;

  const files: Record<string, string> = {
    '.mcp.json': JSON.stringify({ mcpServers }, null, 2),
    [`.github/agents/${recipe.id}.agent.md`]: agentMarkdown,
    [`.github/prompts/${slashCommand}.prompt.md`]: promptMarkdown,
  };

  for (const skill of recipe.skills ?? []) {
    files[`.github/skills/${skill.id}/SKILL.md`] = `---\nname: ${yamlScalar(skill.name)}\ndescription: ${yamlScalar(skill.description)}\n---\n\n${skill.instructions}\n`;
  }

  return files;
}

export function equipRecipe(recipe: Recipe, pantry: Ingredient[]) {
  const mcpServers = buildServers(recipe, pantry);

  return {
    vscode: toVSCodeAgent(recipe, pantry),
    claude: {
      'claude_desktop_config.json': JSON.stringify({ mcpServers }, null, 2),
      'starter-prompt.txt': `${recipe.title}\n\n${recipe.starter_prompt}\n`,
    },
    cursor: {
      '.cursor/mcp.json': JSON.stringify({ mcpServers }, null, 2),
      [`.cursor/rules/${recipe.id}.mdc`]: `---\ndescription: ${recipe.tagline}\nalwaysApply: true\n---\n\n${recipe.system_prompt}\n\n## Starter prompt\n${recipe.starter_prompt}\n`,
    },
  };
}

export function vscodeEquip(recipe: Recipe, pantry: Ingredient[]) {
  return equipRecipe(recipe, pantry).vscode;
}
