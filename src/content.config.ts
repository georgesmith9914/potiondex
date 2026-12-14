import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { file, glob } from 'astro/loaders';

const pantry = defineCollection({
  loader: file('./src/data/pantry.json'),
  schema: z.object({
    id: z.string(),
    name: z.string(),
    emoji: z.string(),
    category: z.string(),
    transport: z.enum(['http', 'stdio']),
    url: z.string().optional(),
    command: z.string().optional(),
    args: z.array(z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
    tools: z.array(z.object({ name: z.string(), description: z.string() })),
    permission_badge: z.string(),
  }),
});

const potions = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './src/data/potions' }),
  schema: z.object({
    id: z.string(),
    title: z.string(),
    tagline: z.string(),
    author: z.string(),
    tip_url: z.string().optional(),
    remixed_from: z.string().optional(),
    vibe_tags: z.array(z.string()),
    ingredients: z.array(z.object({
      ingredient_id: z.string(),
      allowed_tools: z.array(z.string()),
    })),
    system_prompt: z.string(),
    starter_prompt: z.string(),
    time_anchor: z.enum(['8 AM Kickoff', 'Midday Reset', '6 PM Wind-Down', 'Study & Focus', 'Weekend Play']).optional(),
    daily_dynamic: z.boolean().optional(),
    slash_command: z.string().optional(),
    reminder_minutes: z.number().int().positive().optional(),
    skills: z.array(z.object({
      id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      name: z.string().min(2).max(80),
      description: z.string().min(10).max(300),
      instructions: z.string().min(20).max(8000),
    })).optional(),
  }),
});

export const collections = { pantry, potions };