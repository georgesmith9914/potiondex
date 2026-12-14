// Public shelf helpers only: never import private runtime modules here.
export const goals = [
  { id: 'all', label: 'Any little win' },
  { id: 'email-tasks', label: 'Turn important emails into tasks' },
  { id: 'meeting-prep', label: 'Prepare for meetings' },
  { id: 'follow-up', label: 'Draft client follow-ups' },
  { id: 'handoffs', label: 'Keep team handoffs moving' },
  { id: 'updates', label: 'Share what shipped' },
  { id: 'personal', label: 'A little focus & play' },
] as const;

export function potionGoal(id: string): string {
  if (['gmail-linear-tasks', 'gmail-asana-tasks', 'gmail-monday-items'].includes(id)) return 'email-tasks';
  if (id === 'calendar-notion-prep') return 'meeting-prep';
  if (id === 'hubspot-gmail-followup') return 'follow-up';
  if (id === 'github-slack-digest') return 'updates';
  if (['slack-linear-intake', 'slack-asana-intake', 'slack-monday-intake', 'linear-notion-inbox', 'gmail-notion-inbox'].includes(id)) return 'handoffs';
  return 'personal';
}

export function sanitizeBelt(value: unknown, knownIds: ReadonlySet<string>): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && knownIds.has(id)))].slice(0, 5);
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function sanitizeActivity(value: unknown, today: string): string[] {
  // Old activity mixed pinning and copying. Never relabel it as verified copy days.
  if (!value || typeof value !== 'object' || !('kind' in value) || value.kind !== 'prompt-copy' || !('dates' in value) || !Array.isArray(value.dates)) return [];
  return [...new Set(value.dates.filter((day): day is string => validDate(day) && day <= today))].sort().slice(-366);
}

export function spotlightId(recipes: readonly { id: string; daily_dynamic?: boolean }[], today: string): string | undefined {
  const dynamic = recipes.filter((recipe) => recipe.daily_dynamic).map((recipe) => recipe.id).sort();
  if (!dynamic.length || !validDate(today)) return undefined;
  // Consecutive UTC days walk a stable sorted deck, not colliding character sums.
  const day = Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000);
  return dynamic[((day % dynamic.length) + dynamic.length) % dynamic.length];
}