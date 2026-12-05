import potion from '../data/potions/linear-notion-inbox.json';
import type { BrewPlan, NotionPageReference } from '../utils/private-plan';

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const runButton = element<HTMLButtonElement>('run-sync');
const previewButton = element<HTMLButtonElement>('preview-brew');
const select = element<HTMLSelectElement>('destination-page');
const confirmation = element<HTMLInputElement>('confirm-sync');
const destinationStatus = element('destination-status');
const searchButton = element<HTMLButtonElement>('search-pages');
const moreButton = element<HTMLButtonElement>('more-pages');
const query = element<HTMLInputElement>('page-query');
const previewStatus = element('preview-status');
const previewPanel = element('brew-preview');
const issuesList = element('preview-issues');
const result = element('sync-result');
const clearButton = element<HTMLButtonElement>('disconnect-private');
const resultPages = element('result-pages');
type BrewResult = {
  issueCount: number; createdCount: number; skippedCount: number;
  connectionsRetained: boolean; sessionExpiresAt: number | null;
  created?: Array<{ id: string; title: string; url: string; notionPageId: string }>;
  skipped?: Array<{ id: string; identifier: string; page: NotionPageReference }>;
};
class PrivateApiError extends Error {
  constructor(message: string, public readonly result: Partial<BrewResult>) { super(message); }
}
type Destination = { id: string; title: string };
type Status = { connected: { linear: boolean; notion: boolean }; configured: { linear: boolean; notion: boolean }; destination: Destination | null; running: boolean };
let destination: Destination | null = null;
let connected = { linear: false, notion: false };
let plan: BrewPlan | null = null;
let busy = false;
let serverRunning = false;
let revision = 0;
let nextCursor: string | null = null;
let searchQuery = '';
let expiryTimer: ReturnType<typeof setTimeout> | undefined;

async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/private/${path}`, {
    cache: 'no-store',
    ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) {
    const counts = typeof data.createdCount === 'number' ? ` Confirmed: ${data.createdCount} created · ${data.skippedCount ?? 0} skipped. Unconfirmed writes may need checking. Nothing was rolled back.` : '';
    throw new PrivateApiError(`${data.error || 'The brew station is out of reach. Please try again.'}${counts}`, data);
  }
  return data as T;
}

function updateControls() {
  const ready = connected.linear && connected.notion && !serverRunning;
  const fresh = plan && plan.expiresAt > Date.now() && plan.destination.id === destination?.id;
  previewButton.disabled = busy || !ready || !destination;
  select.disabled = query.disabled = searchButton.disabled = moreButton.disabled = busy || !connected.notion || serverRunning;
  confirmation.disabled = busy || !ready || !fresh;
  runButton.disabled = busy || !ready || !fresh || !confirmation.checked;
  const newCount = plan?.issues.filter((issue) => issue.action === 'create').length ?? 0;
  runButton.textContent = !fresh ? 'Take a peek before brewing' : newCount ? `Brew into “${plan!.destination.title}”` : 'Finish this tidy-up · no new pages';
  for (const id of ['connect-linear', 'connect-notion']) element<HTMLAnchorElement>(id).setAttribute('aria-disabled', String(busy));
}

function resetPlan(message = 'Take a fresh peek whenever you’re ready. Nothing has been created.') {
  plan = null;
  clearTimeout(expiryTimer);
  confirmation.checked = false;
  previewPanel.classList.add('hidden');
  issuesList.replaceChildren();
  element('preview-summary').textContent = '';
  previewStatus.textContent = message;
  updateControls();
}

function appendNotionLink(container: HTMLElement, id: string, label: string) {
  if (!/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(id)) return;
  const link = document.createElement('a');
  link.href = `https://www.notion.so/${id.replaceAll('-', '').toLowerCase()}`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.className = 'mt-2 inline-block break-words text-sm font-black text-[#9B4C31] underline underline-offset-4';
  link.textContent = label;
  container.append(link);
}

function clearResultEvidence() {
  resultPages.replaceChildren();
  element('result-destination').replaceChildren();
  element('result-page-evidence').classList.add('hidden');
}

function renderResultEvidence(data: Partial<BrewResult>, home: { id: string; title: string }) {
  clearResultEvidence();
  appendNotionLink(element('result-destination'), home.id, `Open destination: ${home.title}`);
  for (const page of data.created ?? []) {
    const item = document.createElement('li');
    appendNotionLink(item, page.notionPageId, `Created: ${page.title}`);
    resultPages.append(item);
  }
  for (const match of data.skipped ?? []) {
    const item = document.createElement('li');
    appendNotionLink(item, match.page.id, `${match.identifier} · Open matched page: ${match.page.title}`);
    resultPages.append(item);
  }
  element('result-page-evidence').classList.remove('hidden');
}

function renderPlan(snapshot: BrewPlan) {
  plan = snapshot;
  confirmation.checked = false;
  const creates = snapshot.issues.filter((issue) => issue.action === 'create').length;
  const skips = snapshot.issues.length - creates;
  element('preview-summary').textContent = snapshot.issues.length
    ? `A home in “${snapshot.destination.title}”: ${creates} to create · ${skips} already tucked away. Nothing has been created yet.`
    : 'No loose ends in this batch. Linear returned no recent issues—there’s nothing to import.';
  issuesList.replaceChildren();
  for (const issue of snapshot.issues) {
    const item = document.createElement('li');
    item.className = 'rounded-xl border border-[#D8CDB9] bg-white p-4';
    const label = document.createElement('p');
    label.className = 'text-xs font-black text-[#9B4C31]';
    label.textContent = `${issue.identifier} · ${issue.action === 'create' ? 'Create a page' : 'Skip · matched existing page'}`;
    const title = document.createElement('p');
    title.className = 'mt-1 break-words text-sm font-bold';
    title.textContent = issue.title;
    const detail = document.createElement('p');
    detail.className = 'mt-1 break-words text-xs leading-5 text-[#61705F]';
    detail.textContent = `Status: ${issue.status}. ${issue.action === 'create' ? 'The page will include this title, status, and a link back to Linear.' : 'An active child page in this destination contains this issue’s exact import marker. Open the match below to verify it; it will not be edited.'}`;
    item.append(label, title, detail);
    if (issue.existingPage) appendNotionLink(item, issue.existingPage.id, `Open matched page: ${issue.existingPage.title}`);
    issuesList.append(item);
  }
  element('approval-label').textContent = creates
    ? `I approve creating up to ${creates} new child ${creates === 1 ? 'page' : 'pages'} from this exact preview inside “${snapshot.destination.title}”.`
    : 'I’ve reviewed this batch. Finish without creating any pages and keep my connections ready.';
  previewPanel.classList.remove('hidden');
  previewStatus.textContent = 'Your preview is ready. Read the list, then approve only if it looks right.';
  clearTimeout(expiryTimer);
  expiryTimer = setTimeout(() => resetPlan('This preview has cooled. Take a fresh peek before brewing; nothing was created by the preview.'), Math.max(0, snapshot.expiresAt - Date.now()));
  updateControls();
}

async function loadPages(append = false) {
  if (busy || !connected.notion || serverRunning) return;
  busy = true;
  updateControls();
  const version = revision;
  try {
    if (!append) searchQuery = query.value;
    const params = new URLSearchParams({ query: searchQuery });
    if (append && nextCursor) params.set('cursor', nextCursor);
    const data = await api<{ destinations: Destination[]; nextCursor: string | null }>(`destinations?${params}`);
    if (version !== revision) return;
    if (!append) {
      select.replaceChildren(new Option('Choose a page…', ''));
      if (destination) select.add(new Option(destination.title, destination.id));
    }
    for (const page of data.destinations) {
      if (![...select.options].some((option) => option.value === page.id)) select.add(new Option(page.title, page.id));
    }
    select.value = destination?.id ?? '';
    nextCursor = data.nextCursor;
    moreButton.classList.toggle('hidden', !nextCursor);
    if (!data.destinations.length) destinationStatus.textContent = destination ? `No other pages matched. Your chosen home is still “${destination.title}”.` : 'No nooks found yet. Try another search, or reconnect Notion and share the page you want.';
  } catch (error) {
    if (version === revision) destinationStatus.textContent = message(error);
  } finally {
    if (version === revision) { busy = false; updateControls(); }
  }
}

const message = (error: unknown) => error instanceof Error ? error.message : 'A small snag at the brew station. Please try again.';

async function refreshStatus() {
  const version = ++revision;
  busy = true;
  resetPlan('Gather both ingredients and choose their home first.');
  try {
    const data = await api<Status>('status');
    if (version !== revision) return;
    connected = data.connected;
    serverRunning = data.running;
    destination = data.destination;
    for (const provider of ['linear', 'notion'] as const) {
      element(`${provider}-status`).textContent = connected[provider] ? 'Ready to brew' : data.configured[provider] ? 'Not connected' : 'Needs setup';
      element(`connect-${provider}`).textContent = connected[provider] ? `Reconnect ${provider === 'linear' ? 'Linear' : 'Notion'}` : `Connect ${provider === 'linear' ? 'Linear' : 'Notion'}`;
    }
    element('connection-help').textContent = !data.configured.linear || !data.configured.notion
      ? 'This hosted preview isn’t open for brewing yet. PotionDex needs its provider apps configured—you don’t need your own app credentials. Native-client setup is available on the Potion card.'
      : serverRunning ? 'There’s already a brew or peek in progress for this session. Refresh once it finishes.'
      : connected.linear && connected.notion ? 'Both ingredients are on the desk. Your connections are temporary, not a background subscription.'
      : 'Sign in through each service’s own screen. Never paste passwords or access tokens here.';
    destinationStatus.textContent = destination ? `Pages will be created inside “${destination.title}”.` : 'No destination selected. Your tasks can wait while you choose.';
    select.replaceChildren(new Option('Connect Notion to choose a page', ''));
    moreButton.classList.add('hidden');
    busy = false;
    updateControls();
    if (connected.notion) await loadPages();
  } catch {
    if (version !== revision) return;
    connected = { linear: false, notion: false };
    destination = null;
    element('connection-help').textContent = 'The pantry check didn’t arrive. Refresh this page to try again.';
  } finally {
    if (version === revision) { busy = false; updateControls(); }
  }
}

element('destination-search').addEventListener('submit', (event) => { event.preventDefault(); void loadPages(); });
moreButton.addEventListener('click', () => void loadPages(true));
confirmation.addEventListener('change', updateControls);
for (const id of ['connect-linear', 'connect-notion']) element(id).addEventListener('click', (event) => { if (busy) event.preventDefault(); });

select.addEventListener('change', async () => {
  if (busy) return;
  const pageId = select.value;
  const version = ++revision;
  destination = null;
  busy = true;
  resetPlan('A new home means a fresh preview. Choose your page, then peek again.');
  if (!pageId) {
    destinationStatus.textContent = 'Choose a home before taking another peek.';
    busy = false;
    updateControls();
    return;
  }
  try {
    const data = await api<{ destination: Destination }>('destinations', { pageId });
    if (version !== revision) return;
    destination = data.destination;
    destinationStatus.textContent = `Pages will be created inside “${destination.title}”.`;
  } catch (error) {
    if (version === revision) destinationStatus.textContent = message(error);
  } finally {
    if (version === revision) { busy = false; updateControls(); }
  }
});

previewButton.addEventListener('click', async () => {
  if (busy || !destination || !connected.linear || !connected.notion) return;
  const version = ++revision;
  const destinationId = destination.id;
  busy = true;
  result.classList.add('hidden');
  clearResultEvidence();
  resetPlan('Gathering recent issues and checking their Notion home. No pages are being created…');
  previewButton.textContent = 'Taking a peek…';
  try {
    const data = await api<{ plan: BrewPlan }>('preview', { destinationId });
    if (version === revision) renderPlan(data.plan);
  } catch (error) {
    if (version === revision) previewStatus.textContent = message(error);
  } finally {
    if (version === revision) { busy = false; previewButton.textContent = 'Peek again · refresh my issues'; updateControls(); }
  }
});

runButton.addEventListener('click', async () => {
  if (busy || !plan || !confirmation.checked || plan.expiresAt <= Date.now()) { updateControls(); return; }
  const approved = plan;
  const version = ++revision;
  busy = true;
  clearResultEvidence();
  resetPlan('Brewing only your approved list. No extra issues will be added…');
  runButton.textContent = 'Tucking your loose ends away…';
  result.classList.remove('hidden');
  element('result-title').textContent = 'A little tidying, underway';
  element('result-detail').textContent = 'Checking the destination once more, then creating only approved new pages.';
  try {
    const data = await api<BrewResult>('sync', { destinationId: approved.destination.id, previewId: approved.id });
    if (version !== revision) return;
    element('result-mark').textContent = '✦';
    element('result-title').textContent = data.createdCount ? 'Your loose ends have landed.' : data.issueCount ? 'No new pages: existing imports matched.' : 'No loose ends in this batch.';
    element('result-detail').textContent = `${data.createdCount} ${data.createdCount === 1 ? 'page' : 'pages'} created · ${data.skippedCount} already tucked away · ${data.issueCount} ${data.issueCount === 1 ? 'issue' : 'issues'} reviewed. ${data.connectionsRetained ? 'Connections stay ready for twenty minutes after this brew. Take a fresh peek to brew again, or disconnect to clear them now.' : 'Your session has ended. Reconnect when you’re ready to brew again.'} You don’t have to finish everything to call it a day.`;
    renderResultEvidence(data, approved.destination);
    result.focus();
    await refreshStatus();
  } catch (error) {
    if (version !== revision) return;
    element('result-mark').textContent = '☕';
    element('result-title').textContent = 'A little pause in the potion.';
    element('result-detail').textContent = message(error);
    if (error instanceof PrivateApiError) renderResultEvidence(error.result, approved.destination);
    result.focus();
    await refreshStatus();
  }
});

clearButton.addEventListener('click', async () => {
  ++revision; // Ignore private responses arriving after the user clears this desk.
  busy = true;
  resetPlan('Clearing the desk…');
  result.classList.add('hidden');
  clearResultEvidence();
  element('result-detail').textContent = '';
  clearButton.disabled = true;
  try {
    await api('disconnect', {});
    await refreshStatus();
    clearButton.textContent = 'Session cleared';
    previewStatus.textContent = 'Desk cleared. Reconnect whenever you’re ready for another little tidy-up.';
  } catch (error) {
    previewStatus.textContent = message(error);
    busy = false;
    updateControls();
  } finally { clearButton.disabled = false; }
});

const pinButton = element<HTMLButtonElement>('pin-brew');
function pinned(): string[] {
  const value: unknown = JSON.parse(localStorage.getItem('potiondex-belt') ?? '[]');
  return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string'))].slice(0, 5) : [];
}
function renderPin() {
  try {
    const saved = pinned().includes(potion.id);
    pinButton.setAttribute('aria-pressed', String(saved));
    pinButton.textContent = saved ? 'Pinned to my Belt ✓' : 'Pin to my Potion Belt';
  } catch { element('belt-note').textContent = 'Browser storage is unavailable. You can still brew without pinning.'; }
}
pinButton.addEventListener('click', () => {
  try {
    const ids = pinned();
    if (!ids.includes(potion.id) && ids.length >= 5) { element('belt-note').textContent = 'Your five pockets are full. Unpin a Potion on the shelf to make a little room.'; return; }
    localStorage.setItem('potiondex-belt', JSON.stringify(ids.includes(potion.id) ? ids.filter((id) => id !== potion.id) : [...ids, potion.id]));
    element('belt-note').textContent = 'Just the Potion shortcut, saved on this browser. Never your tasks.';
    renderPin();
  } catch { element('belt-note').textContent = 'Couldn’t save the shortcut here. Brewing still works without it.'; }
});
window.addEventListener('storage', (event) => { if (event.key === 'potiondex-belt') renderPin(); });
window.addEventListener('pagehide', () => { ++revision; resetPlan(); clearResultEvidence(); element('result-detail').textContent = ''; });
window.addEventListener('pageshow', (event) => { if (event.persisted) void refreshStatus(); });
renderPin();
void refreshStatus();