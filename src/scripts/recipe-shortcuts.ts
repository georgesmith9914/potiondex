import { sanitizeActivity, sanitizeBelt } from '../utils/discovery';

const recipe: { id: string; title: string; starter: string; knownIds: string[] } = JSON.parse(document.querySelector('#recipe-shortcut-data')!.textContent ?? '{}');
const knownIds = new Set(recipe.knownIds);
const pin = document.querySelector<HTMLButtonElement>('#pin-recipe')!;
const copy = document.querySelector<HTMLButtonElement>('#copy-starter')!;
const feedback = document.querySelector<HTMLElement>('#shortcut-status')!;
let available = true;
function read(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); }
  catch { available = false; return null; }
}
function save(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { available = false; }
}
let pinned = sanitizeBelt(read('potiondex-belt'), knownIds);
function reflectPin(): void {
  const saved = pinned.includes(recipe.id);
  pin.textContent = saved ? 'Pinned ✓' : 'Pin to Potion Belt';
  pin.setAttribute('aria-pressed', String(saved));
}
reflectPin();
pin.addEventListener('click', () => {
  if (pinned.includes(recipe.id)) { feedback.textContent = 'Already on your belt. Open the shelf for quick launch.'; return; }
  if (pinned.length >= 5) { feedback.textContent = 'Your belt has five favorites. Remove one on the shelf to make room.'; return; }
  pinned = [...pinned, recipe.id];
  save('potiondex-belt', pinned);
  reflectPin();
  feedback.textContent = available ? `${recipe.title} pinned. Your shortcut is ready on the shelf.` : 'Pinned for this visit only. Browser storage is unavailable or unreadable; saving across reloads is not guaranteed.';
});
copy.addEventListener('click', async () => {
  copy.disabled = true;
  try {
    await navigator.clipboard.writeText(recipe.starter);
    const today = new Date().toISOString().slice(0, 10);
    const dates = sanitizeActivity(read('potiondex-activity'), today);
    save('potiondex-activity', { kind: 'prompt-copy', dates: sanitizeActivity({ kind: 'prompt-copy', dates: [...dates, today] }, today) });
    document.querySelector<HTMLElement>('#recipe-copy-fallback')!.hidden = true;
    document.querySelector<HTMLTextAreaElement>('#recipe-copy-text')!.value = '';
    feedback.textContent = available ? 'Starter copied. Paste it into your AI client; no workflow has run yet.' : 'Starter copied. Browser storage is unavailable or unreadable, so the local copy-day count may not be saved.';
  } catch {
    const text = document.querySelector<HTMLTextAreaElement>('#recipe-copy-text')!;
    text.value = recipe.starter;
    document.querySelector<HTMLElement>('#recipe-copy-fallback')!.hidden = false;
    text.focus();
    text.select();
    feedback.textContent = 'Clipboard unavailable. Select and copy the starter below.';
  } finally { copy.disabled = false; }
});
window.addEventListener('storage', (event) => {
  if (event.key !== null && event.key !== 'potiondex-belt') return;
  pinned = sanitizeBelt(read('potiondex-belt'), knownIds);
  reflectPin();
});