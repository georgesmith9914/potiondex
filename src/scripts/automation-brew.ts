import { getAutomation } from '../utils/automation-catalog';
import type { AutomationPlan } from '../utils/private-session';
import type { Resource } from '../utils/automation-adapters';
import { automationLink } from '../utils/automation-links';

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const potion = getAutomation(el('automation-desk').dataset.potionId!)!;
const providers = [potion.sourceProvider, potion.destinationProvider];
const names: Record<string, string> = { slack: 'Slack', github: 'GitHub', calendar: 'Google Calendar', gmail: 'Gmail', hubspot: 'HubSpot', linear: 'Linear', notion: 'Notion', asana: 'Asana', monday: 'monday.com' };
const source = el<HTMLSelectElement>('source-resource');
const destination = el<HTMLSelectElement>('destination-resource');
const date = document.getElementById('brew-date') as HTMLInputElement | null;
const previewButton = el<HTMLButtonElement>('preview-automation');
const runButton = el<HTMLButtonElement>('run-automation');
const approve = el<HTMLInputElement>('approve-automation');
const items = el('preview-items');
const result = el('automation-result');
type Status = { configured: Record<string, boolean>; connected: Record<string, boolean>; expiresAt: number | null; running: boolean };
type Result = { issueCount: number; createdCount: number; skippedCount: number; created: Resource[]; skipped: Resource[]; destination: Resource | null; connectionsRetained: boolean; error?: string };
class ApiError extends Error { constructor(readonly data: Partial<Result>, readonly status: number) { super(data.error || 'The brew station could not finish this request.'); } }
let ready = false;
let busy = false;
let revision = 0;
let plan: AutomationPlan | null = null;
let previewTimer: ReturnType<typeof setTimeout> | undefined;
let sessionTimer: ReturnType<typeof setTimeout> | undefined;
const today = new Date();
if (potion.defaultDate === 'tomorrow') today.setUTCDate(today.getUTCDate() + 1);
const defaultDate = today.toISOString().slice(0, 10);
if (date && potion.dateMode !== 'none') date.value = defaultDate;

async function api<T>(action: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/private/automation/${potion.id}/${action}`, {
    cache: 'no-store', ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new ApiError(data, response.status);
  return data;
}
const message = (error: unknown) => error instanceof Error ? error.message : 'A small snag. Take a fresh peek and try again.';
function controls() {
  const fresh = !!plan && plan.expiresAt > Date.now();
  source.disabled = destination.disabled = !ready || busy;
  if (date) date.disabled = busy;
  el<HTMLButtonElement>('refresh-resources').disabled = busy || !ready;
  previewButton.disabled = busy || !ready || !source.value || !destination.value || (!!date && !date.validity.valid);
  approve.disabled = busy || !ready || !fresh;
  runButton.disabled = busy || !ready || !fresh || !approve.checked;
  runButton.textContent = fresh ? `${potion.writeLabel} into “${plan!.destination.title}”` : 'Take a peek before brewing';
  for (const provider of providers) el(`connect-${provider}`).setAttribute('aria-disabled', String(busy));
}
function resetPlan(text = 'Choose your resources, then take a fresh peek. Nothing has been created by previewing.') {
  plan = null; clearTimeout(previewTimer); approve.checked = false;
  el('approval-label').textContent = 'I approve only the exact output, recipients, and destination in this preview.';
  el('automation-preview').hidden = true; items.replaceChildren(); el('preview-summary').textContent = '';
  el('preview-status').textContent = text; controls();
}
function clearResult() {
  result.hidden = true;
  for (const id of ['result-title', 'result-detail', 'result-destination', 'result-links']) el(id).replaceChildren();
}
function link(container: HTMLElement, resource: Resource, label: string, reviewedDestination?: Resource) {
  if (!resource.url) return;
  let url: URL;
  try { url = new URL(resource.url); } catch { return; }
  if (!automationLink(resource.url)) return;
  // The host policy alone is not account identity. Bind monday evidence to the
  // server-reviewed destination's tenant, not just any *.monday.com account.
  if (url.hostname.endsWith('.monday.com')) {
    try { if (!reviewedDestination?.url || url.hostname !== new URL(reviewedDestination.url).hostname) return; }
    catch { return; }
  }
  const anchor = document.createElement('a');
  anchor.href = url.href; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer';
  anchor.className = 'mt-2 inline-block break-words text-sm font-black text-[#9B4C31] underline underline-offset-4';
  anchor.textContent = label; container.append(anchor);
}
function renderPlan(snapshot: AutomationPlan) {
  plan = snapshot; approve.checked = false; items.replaceChildren();
  const creates = snapshot.items.filter((item) => item.action === 'create').length;
  el('preview-summary').textContent = `From “${snapshot.source.title}” into “${snapshot.destination.title}”: ${creates} to create · ${snapshot.items.length - creates} matched imports. ${snapshot.items.length ? 'Review the exact output below.' : 'No eligible items in this batch. No writes are proposed.'}`;
  for (const item of snapshot.items) {
    const li = document.createElement('li'); li.className = 'min-w-0 rounded-xl border border-[#D8CDB9] bg-white p-4';
    const heading = document.createElement('h3'); heading.className = 'break-words text-sm font-black'; heading.textContent = `${item.action === 'skip' ? 'Skip · matched import' : 'Create'} · ${item.title}`;
    li.append(heading);
    if (item.recipient) { const recipient = document.createElement('p'); recipient.className = 'mt-2 break-words text-sm font-bold'; recipient.textContent = `Draft recipient: ${item.recipient} — never sent`; li.append(recipient); }
    const body = document.createElement('pre'); body.className = 'mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs leading-6'; body.style.overflowWrap = 'anywhere'; body.textContent = item.body; li.append(body);
    link(li, { id: item.id, title: item.title, url: item.sourceUrl }, 'Open source', snapshot.destination);
    if (item.existing) { li.append(document.createElement('br')); link(li, item.existing, `Open matched item: ${item.existing.title}`, snapshot.destination); }
    items.append(li);
  }
  el('approval-label').textContent = `I approve up to ${creates} new ${potion.destinationProvider === 'gmail' ? 'drafts (never sent)' : 'items'}, with only the exact text${potion.destinationProvider === 'gmail' ? ' and recipients' : ''} shown here, inside “${snapshot.destination.title}”.`;
  el('automation-preview').hidden = false;
  el('preview-status').textContent = 'Read the output and match links, then approve only if it looks right.';
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => resetPlan('This preview has cooled. Take a fresh peek before approving again.'), Math.max(0, snapshot.expiresAt - Date.now()));
  controls();
}
function renderResult(data: Partial<Result>, error?: string) {
  clearResult(); result.hidden = false;
  el('result-title').textContent = error ? 'A little pause in the potion.' : 'Your little wins have landed.';
  el('result-detail').textContent = `${error ? `${error} ` : ''}${typeof data.createdCount === 'number' ? `Confirmed: ${data.createdCount} created · ${data.skippedCount ?? 0} matched imports · ${data.issueCount ?? 0} reviewed. ` : ''}${data.connectionsRetained ? 'Connections stay ready for another brew. Take a fresh preview and approve again.' : 'Check your connection status before trying again.'}${error ? ' Check the destination for unconfirmed writes; nothing was rolled back.' : ''}`;
  if (data.destination) link(el('result-destination'), data.destination, `Open destination: ${data.destination.title}`, data.destination);
  for (const [label, references] of [['Created', data.created ?? []], ['Matched', data.skipped ?? []]] as const) {
    for (const resource of references) { const li = document.createElement('li'); const text = document.createElement('p'); text.textContent = `${label}: ${resource.title}`; text.className = 'break-words text-sm'; li.append(text); link(li, resource, 'Open item', data.destination ?? undefined); el('result-links').append(li); }
  }
  result.focus();
}
async function refresh() {
  const version = ++revision; busy = true; resetPlan();
  const selected = { source: source.value, destination: destination.value };
  try {
    const status = await api<Status>('status'); if (version !== revision) return;
    ready = providers.every((provider) => status.connected[provider]) && !status.running;
    for (const provider of providers) {
      el(`status-${provider}`).textContent = status.connected[provider] ? 'Ready to brew' : status.configured[provider] ? 'Connect with this Potion’s permissions' : 'Needs operator setup';
      el(`connect-${provider}`).textContent = `${status.connected[provider] ? 'Reconnect' : 'Connect'} ${names[provider]}`;
    }
    el('connection-help').textContent = status.running ? 'Another brew is in progress in this session. Refresh when it finishes.' : ready ? 'Both ingredients are ready. Your connections are temporary, not a background subscription.' : 'Connect both ingredients. If one needs operator setup, native Equip remains available on the card.';
    source.replaceChildren(new Option('Choose your source…', '')); destination.replaceChildren(new Option('Choose your destination…', ''));
    if (ready) {
      for (const [kind, select] of [['source', source], ['destination', destination]] as const) {
        const data = await api<{ resources: Resource[] }>(`resources?kind=${kind}`); if (version !== revision) return;
        data.resources.forEach((resource) => select.add(new Option(resource.title, resource.id)));
        if ([...select.options].some((option) => option.value === selected[kind])) select.value = selected[kind];
      }
      el('resource-status').textContent = 'Choose from your authorized resources. No IDs or URLs to paste.';
    } else el('resource-status').textContent = 'Connect the ingredients to see your choices.';
    clearTimeout(sessionTimer);
    if (status.expiresAt) sessionTimer = setTimeout(() => { clearResult(); void refresh(); }, Math.max(0, status.expiresAt - Date.now()));
  } catch (error) {
    if (version !== revision) return;
    ready = false; el('resource-status').textContent = message(error);
  } finally { if (version === revision) { busy = false; controls(); } }
}
for (const input of [source, destination, ...(date ? [date] : [])]) input.addEventListener('change', () => { ++revision; resetPlan('A new choice means fresh approval. Take another peek.'); clearResult(); });
approve.addEventListener('change', controls);
for (const provider of providers) el(`connect-${provider}`).addEventListener('click', (event) => { if (busy) event.preventDefault(); });
el('refresh-resources').addEventListener('click', () => { if (!busy) { clearResult(); void refresh(); } });
previewButton.addEventListener('click', async () => {
  if (previewButton.disabled) return;
  const version = ++revision; busy = true; clearResult(); resetPlan('Gathering fresh source data and checking matches. No writes are being made…');
  try {
    const data = await api<{ plan: AutomationPlan }>('preview', { sourceId: source.value, destinationId: destination.value, date: potion.dateMode === 'none' ? defaultDate : date!.value });
    if (version === revision) renderPlan(data.plan);
  } catch (error) { if (version === revision) el('preview-status').textContent = message(error); }
  finally { if (version === revision) { busy = false; controls(); } }
});
runButton.addEventListener('click', async () => {
  if (runButton.disabled || !plan || plan.expiresAt <= Date.now()) { controls(); return; }
  const approved = plan; const version = ++revision; busy = true; resetPlan('Brewing only the reviewed snapshot. No extra source items will be fetched.'); clearResult();
  try {
    const data = await api<Result>('run', { previewId: approved.id }); if (version !== revision) return;
    renderResult(data); await refresh();
  } catch (error) {
    if (version !== revision) return;
    renderResult(error instanceof ApiError ? error.data : {}, message(error)); await refresh();
  } finally { if (version === revision) { busy = false; controls(); } }
});
el('disconnect-automation').addEventListener('click', async () => {
  ++revision; busy = true; ready = false; resetPlan('Clearing the desk…'); clearResult(); clearTimeout(sessionTimer);
  source.replaceChildren(new Option('Connect to choose…', '')); destination.replaceChildren(new Option('Connect to choose…', ''));
  try {
    const response = await fetch('/api/private/disconnect', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!response.ok) throw new Error('The server could not confirm disconnect. Retry to clear server access.');
    await refresh(); el('preview-status').textContent = 'Desk cleared. Reconnect whenever you’re ready.';
  } catch (error) { el('preview-status').textContent = message(error); busy = false; controls(); }
});
window.addEventListener('pagehide', () => { ++revision; clearTimeout(sessionTimer); resetPlan(); clearResult(); source.replaceChildren(); destination.replaceChildren(); el('resource-status').textContent = ''; });
window.addEventListener('pageshow', (event) => { if (event.persisted) void refresh(); });
void refresh();