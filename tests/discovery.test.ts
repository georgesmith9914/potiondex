import { describe, expect, it } from 'vitest';
import { goals, potionGoal, sanitizeActivity, sanitizeBelt, spotlightId } from '../src/utils/discovery';

describe('public Potion discovery', () => {
  it.each([
    ['gmail-linear-tasks', 'email-tasks'], ['gmail-asana-tasks', 'email-tasks'], ['gmail-monday-items', 'email-tasks'],
    ['slack-asana-intake', 'handoffs'], ['slack-monday-intake', 'handoffs'], ['linear-notion-inbox', 'handoffs'],
    ['calendar-notion-prep', 'meeting-prep'], ['hubspot-gmail-followup', 'follow-up'], ['github-slack-digest', 'updates'],
    ['pocket-dungeon-master', 'personal'], ['midday-weather-desk', 'personal'],
  ])('classifies %s by actual outcome', (id, goal) => {
    expect(potionGoal(id)).toBe(goal);
    expect(goals.some((entry) => entry.id === goal)).toBe(true);
  });

  const known = new Set(['a', 'b', 'c', 'd', 'e', 'f']);
  it.each([null, 'a', {}, 10, true, { length: 1 }, ['missing', false, null, {}, 1]])('ignores malformed belt %j', (value) => {
    expect(sanitizeBelt(value, known)).toEqual([]);
  });
  it('deduplicates, caps at five and rejects arbitrary/removed IDs', () => {
    expect(sanitizeBelt(['a', 'a', '<script>', 'b', 'c', 'd', 'e', 'f'], known)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
  it.each([null, [], { dates: ['2026-12-13'] }, { kind: 'prompt-copy', dates: '2026-12-13' }, { lastAction: '2026-12-13' }])('does not rebrand legacy pin/streak data %j as copies', (value) => {
    expect(sanitizeActivity(value, '2026-12-14')).toEqual([]);
  });
  it('sorts real UTC dates, rejecting duplicates, future days and impossible dates', () => {
    expect(sanitizeActivity({ kind: 'prompt-copy', dates: ['2026-12-14', '2026-02-29', '2024-02-29', '2026-12-13', '2026-12-13', '2026-12-15', 'invalid', null] }, '2026-12-14')).toEqual(['2024-02-29', '2026-12-13', '2026-12-14']);
  });
  it('bounds local activity history', () => {
    const dates = Array.from({ length: 500 }, (_, index) => new Date(Date.UTC(2025, 0, index + 1)).toISOString().slice(0, 10));
    expect(sanitizeActivity({ kind: 'prompt-copy', dates }, '2026-12-14')).toHaveLength(366);
  });
  it('rotates a stable sorted live-data deck across consecutive UTC days', () => {
    const deck = [{ id: 'b', daily_dynamic: true }, { id: 'a', daily_dynamic: true }, { id: 'not-live', daily_dynamic: false }];
    expect(spotlightId(deck, '2026-12-14')).toBe(spotlightId([...deck].reverse(), '2026-12-14'));
    expect(spotlightId(deck, '2026-12-14')).not.toBe(spotlightId(deck, '2026-12-15'));
    expect(['a', 'b']).toContain(spotlightId(deck, '2026-12-14'));
    expect(spotlightId([], '2026-12-14')).toBeUndefined();
    expect(spotlightId(deck, 'bad')).toBeUndefined();
    expect(spotlightId(deck, '2026-02-29')).toBeUndefined();
  });
});