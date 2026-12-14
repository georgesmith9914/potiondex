import { sanitizeActivity, sanitizeBelt } from '../utils/discovery';

type PublicPotion = { id: string; title: string; starter_prompt: string; time_anchor: string; path?: string };
const data = document.querySelector('#public-potion-data');
const recipes: PublicPotion[] = JSON.parse(data?.textContent ?? '[]');
const byId = new Map(recipes.map((recipe) => [recipe.id, recipe]));
const ids = new Set(byId.keys());
const beltKey = 'potiondex-belt';
const activityKey = 'potiondex-activity';
const today = () => new Date().toISOString().slice(0, 10);
let storageWorks = true;
function read(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); }
  catch { storageWorks = false; return null; }
}
function save(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { storageWorks = false; }
}
let pinned = sanitizeBelt(read(beltKey), ids);
let dates = sanitizeActivity(read(activityKey), today());
const belt = document.querySelector<HTMLElement>('#potion-belt')!;
const count = document.querySelector<HTMLElement>('#belt-count')!;
const badge = document.querySelector<HTMLElement>('#brewing-badge')!;
const feedback = document.querySelector<HTMLElement>('#belt-feedback')!;
const fallback = document.querySelector<HTMLTextAreaElement>('#prompt-fallback')!;
const fallbackPanel = document.querySelector<HTMLElement>('#prompt-fallback-panel')!;
const storageNote = document.querySelector<HTMLElement>('#storage-note')!;

function announce(message: string): void {
  feedback.textContent = message;
  storageNote.hidden = storageWorks;
}
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text: string, className = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
}
function renderBelt(): void {
  belt.replaceChildren();
  count.textContent = `${pinned.length} of 5 pinned`;
  badge.textContent = `${dates.length} prompt-copy ${dates.length === 1 ? 'day' : 'days'} · on this device`;
  if (!pinned.length) {
    const empty = node('p', 'Your pockets are ready. Pin a Potion from the gallery, then open its desk or copy its starter here.', 'text-sm leading-7 text-[#50634A] sm:col-span-2 lg:col-span-5');
    belt.append(empty);
  }
  pinned.forEach((id) => {
    const recipe = byId.get(id)!;
    const card = node('div', '', 'flex flex-col rounded-2xl border border-[#D8CDB9] bg-[#FFFDF7] p-4');
    card.append(node('h3', recipe.title, 'font-black leading-tight'), node('p', recipe.time_anchor, 'mt-1 text-xs font-bold text-[#50634A]'));
    const open = node('a', recipe.path ? 'Open brewing desk →' : 'Open native setup →', 'mt-3 text-sm font-black text-[#874027] underline');
    open.href = recipe.path ?? `/recipes/${id}`;
    const copy = node('button', 'Copy starter prompt', 'copy-prompt mt-3 w-full rounded-xl bg-[#3F6047] px-3 py-2 text-sm font-black text-white');
    copy.dataset.id = id;
    copy.setAttribute('aria-label', `Copy starter prompt for ${recipe.title}`);
    const remove = node('button', 'Remove', 'unpin mt-2 w-full text-sm font-bold text-[#874027]');
    remove.dataset.id = id;
    remove.setAttribute('aria-label', `Remove ${recipe.title} from belt`);
    card.append(open, copy, remove);
    belt.append(card);
  });
  document.querySelectorAll<HTMLButtonElement>('.pin-button').forEach((button) => {
    const saved = pinned.includes(button.dataset.recipe ?? '');
    button.textContent = saved ? 'Pinned ✓' : 'Pin to belt';
    button.setAttribute('aria-pressed', String(saved));
    button.disabled = false;
  });
  storageNote.hidden = storageWorks;
}

document.querySelectorAll<HTMLButtonElement>('.pin-button').forEach((button) => {
  button.addEventListener('click', () => {
    const id = button.dataset.recipe;
    if (!id || !byId.has(id)) return;
    if (pinned.includes(id)) { announce('Already in your pocket. Open it from your Potion Belt.'); return; }
    if (pinned.length >= 5) { announce('Five favorites fit in this belt. Remove one to make a little room.'); return; }
    pinned = [...pinned, id];
    save(beltKey, pinned);
    renderBelt();
    announce(`${byId.get(id)!.title} pinned. Your shortcut is ready below.`);
  });
});

belt.addEventListener('click', async (event) => {
  const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[data-id]') : null;
  const recipe = target && byId.get(target.dataset.id ?? '');
  if (!target || !recipe) return;
  if (target.classList.contains('unpin')) {
    const removedIndex = pinned.indexOf(recipe.id);
    pinned = pinned.filter((id) => id !== recipe.id);
    save(beltKey, pinned);
    fallbackPanel.hidden = true;
    fallback.value = '';
    renderBelt();
    const buttons = belt.querySelectorAll<HTMLButtonElement>('.unpin');
    (buttons[Math.min(removedIndex, buttons.length - 1)] ?? document.querySelector<HTMLElement>('#belt-heading'))?.focus();
    announce(`${recipe.title} removed from your belt.`);
  } else if (target.classList.contains('copy-prompt')) {
    target.disabled = true;
    try {
      await navigator.clipboard.writeText(recipe.starter_prompt);
      dates = sanitizeActivity({ kind: 'prompt-copy', dates: [...dates, today()] }, today());
      save(activityKey, { kind: 'prompt-copy', dates });
      badge.textContent = `${dates.length} prompt-copy ${dates.length === 1 ? 'day' : 'days'} · on this device`;
      fallbackPanel.hidden = true;
      fallback.value = '';
      announce('Starter copied. Paste it into your own AI client; no workflow has run yet.');
    } catch {
      fallback.value = recipe.starter_prompt;
      fallbackPanel.hidden = false;
      fallback.focus();
      fallback.select();
      announce('Clipboard unavailable. Select and copy the starter below, or open the Potion for setup.');
    } finally { target.disabled = false; }
  }
});

window.addEventListener('storage', (event) => {
  if (event.key !== null && event.key !== beltKey && event.key !== activityKey) return;
  pinned = sanitizeBelt(read(beltKey), ids);
  dates = sanitizeActivity(read(activityKey), today());
  fallbackPanel.hidden = true;
  fallback.value = '';
  renderBelt();
});
renderBelt();

const search = document.querySelector<HTMLInputElement>('#potion-search')!;
const goal = document.querySelector<HTMLSelectElement>('#potion-goal')!;
const runtime = document.querySelector<HTMLSelectElement>('#potion-runtime')!;
const resultCount = document.querySelector<HTMLElement>('#result-count')!;
const empty = document.querySelector<HTMLElement>('#gallery-empty')!;
let anchor = 'All';
const ritualButtons = document.querySelectorAll<HTMLButtonElement>('.ritual-filter');
function filter(): void {
  const words = search.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  let visible = 0;
  document.querySelectorAll<HTMLElement>('.potion-card').forEach((card) => {
    const matches = words.every((word) => card.dataset.search?.includes(word))
      && (goal.value === 'all' || card.dataset.goal === goal.value)
      && (runtime.value === 'all' || runtime.value === 'native' || card.dataset.hosted === 'true')
      && (anchor === 'All' || card.dataset.anchor === anchor);
    card.hidden = !matches;
    if (matches) visible++;
  });
  resultCount.textContent = `${visible} ${visible === 1 ? 'Potion' : 'Potions'} on the shelf`;
  empty.hidden = visible > 0;
  ritualButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.anchor === anchor)));
}
ritualButtons.forEach((button) => button.addEventListener('click', () => { anchor = button.dataset.anchor ?? 'All'; filter(); }));
search.addEventListener('input', filter);
goal.addEventListener('change', filter);
runtime.addEventListener('change', filter);
document.querySelectorAll<HTMLButtonElement>('.reset-discovery').forEach((button) => button.addEventListener('click', () => {
  search.value = '';
  goal.value = 'all';
  runtime.value = 'all';
  anchor = 'All';
  filter();
  search.focus();
}));
document.querySelector<HTMLElement>('#discovery-controls')!.hidden = false;
filter();