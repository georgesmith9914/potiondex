import type { APIRoute } from 'astro';
import { z } from 'zod';
import pantry from '../../data/pantry.json';
import { Octokit } from 'octokit';

const recipeSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  title: z.string().min(3).max(80),
  tagline: z.string().min(3).max(160),
  author: z.string().min(1).max(80),
  tip_url: z.string().url().optional(),
  remixed_from: z.string().optional(),
  vibe_tags: z.array(z.string()).min(1).max(6),
  ingredients: z.array(z.object({
    ingredient_id: z.string(),
    allowed_tools: z.array(z.string()).min(1),
  })).min(1).max(8),
  system_prompt: z.string().min(20).max(4000),
  starter_prompt: z.string().min(10).max(1000),
  time_anchor: z.enum(['8 AM Kickoff', 'Midday Reset', '6 PM Wind-Down', 'Study & Focus', 'Weekend Play']).optional(),
  daily_dynamic: z.boolean().optional(),
  slash_command: z.string().optional(),
  reminder_minutes: z.number().int().positive().optional(),
  skills: z.array(z.object({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    name: z.string().min(2).max(80),
    description: z.string().min(10).max(300),
    instructions: z.string().min(20).max(8000),
  })).max(5).optional(),
});

const publishWindows = new Map<string, number[]>();

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const key = clientAddress ?? 'unknown';
  const now = Date.now();
  const recent = (publishWindows.get(key) ?? []).filter((timestamp) => now - timestamp < 60_000);
  if (recent.length >= 5) {
    return new Response(JSON.stringify({ error: 'Too many submissions. Please try again shortly.' }), { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '60' } });
  }
  recent.push(now);
  publishWindows.set(key, recent);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  const parsed = recipeSchema.safeParse(body);
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: 'Recipe validation failed', issues: parsed.error.issues }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  const recipe = parsed.data;
  const allowedPantry = new Set(pantry.map((item) => item.id));
  for (const ingredient of recipe.ingredients) {
    if (!allowedPantry.has(ingredient.ingredient_id)) {
      return new Response(JSON.stringify({ error: `Unknown pantry ingredient: ${ingredient.ingredient_id}` }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    const pantryItem = pantry.find((item) => item.id === ingredient.ingredient_id)!;
    const allowedNames = new Set(pantryItem.tools.map((tool) => tool.name));
    if (ingredient.allowed_tools.some((tool) => !allowedNames.has(tool))) {
      return new Response(JSON.stringify({ error: `Tool is not allowed for ${ingredient.ingredient_id}` }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
  }

  const token = import.meta.env.GITHUB_TOKEN;
  const owner = import.meta.env.GITHUB_REPO_OWNER;
  const repo = import.meta.env.GITHUB_REPO_NAME;
  if (!token || !owner || !repo) {
    return new Response(JSON.stringify({ error: 'Publishing is not configured on this server' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  }

  try {
    const github = new Octokit({ auth: token });
    const branch = `recipe/${recipe.id}-${Date.now()}`;
    const base = await github.rest.repos.get({ owner, repo });
    const defaultBranch = base.data.default_branch;
    const baseRef = await github.rest.git.getRef({ owner, repo, ref: `heads/${defaultBranch}` });
    await github.rest.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha: baseRef.data.object.sha });

    const content = `${JSON.stringify(recipe, null, 2)}\n`;
    await github.rest.repos.createOrUpdateFileContents({
      owner,
      repo,
      branch,
      path: `src/data/potions/${recipe.id}.json`,
      message: `feat(recipe): publish ${recipe.title}`,
      content: Buffer.from(content).toString('base64'),
    });

    const pull = await github.rest.pulls.create({
      owner,
      repo,
      head: branch,
      base: defaultBranch,
      title: `Add recipe: ${recipe.title}`,
      body: `Community recipe submission from PotionDex.\n\n**Author:** ${recipe.author}\n`,
    });

    return new Response(JSON.stringify({ url: pull.data.html_url, number: pull.data.number }), { status: 201, headers: { 'Content-Type': 'application/json' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'GitHub publishing failed';
    return new Response(JSON.stringify({ error: message }), { status: 502, headers: { 'Content-Type': 'application/json' } });
  }
};
