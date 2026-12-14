import { z } from 'zod';
import { AutomationAdapterError } from './automation-adapters';
import type { AutomationItem, Resource, Tokens } from './automation-adapters';
import { automationLink } from './automation-links';

type Provider = 'asana' | 'monday';
const gid = z.string().regex(/^[1-9]\d{0,29}$/);
const key = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
// Provider names are not our 500-character display contract. Parse real strings,
// then bound display labels without rejecting unrelated long/empty names.
const name = z.string().max(100_000);
const content = z.string().max(100_000);
const ref = z.object({ gid });
const page = { next_page: z.object({ offset: z.string().min(1) }).nullable() };
const projectFields = 'gid,name,archived,workspace.gid,team.gid';
const projectSchema = z.object({ gid, name, archived: z.boolean(), workspace: ref, team: ref.nullable() });
const taskFields = 'gid,name,notes,workspace.gid,projects.gid';
const taskSchema = z.object({ gid, name, notes: content, workspace: ref, projects: z.array(ref).max(100) });
const groupSchema = z.object({ id: key, title: name, archived: z.boolean().nullable(), deleted: z.boolean().nullable() });
const activeGroup = (group: z.infer<typeof groupSchema>) => group.archived === false && group.deleted === false;
const columnSchema = z.object({ id: key, title: name, type: z.string(), archived: z.boolean() });
const visibleList = <T extends z.ZodTypeAny>(schema: T) => z.array(schema.nullable()).max(100).nullable().transform((values): z.infer<T>[] => (values ?? []).filter((value) => value !== null));
// Board.access_level is documented for the pinned 2026-10 API. Never infer
// writability from board_kind, ownership, or a successful read alone.
const boardFields = 'id name state access_level workspace_id url groups { id title archived deleted } columns { id title type archived }';
const boardSchema = z.object({ id: gid, name, state: z.enum(['active', 'archived', 'deleted', 'all']), access_level: z.enum(['edit', 'view']), workspace_id: gid.nullable(), url: z.string().url(), groups: visibleList(groupSchema), columns: visibleList(columnSchema) });
const mondayItemFields = 'id name state url board { id } group { id } column_values { id type text }';
const mondayItem = z.object({ id: gid, name, state: z.enum(['active', 'archived', 'deleted', 'all']).nullable(), url: z.string().url(), board: z.object({ id: gid }).nullable(), group: z.object({ id: key }).nullable(), column_values: visibleList(z.object({ id: key, type: z.string(), text: z.string().nullable() })) });
const clean = (value: string) => value.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
const displayName = (value: string, fallback: string) => clean(value).slice(0, 500) || fallback;
function fail(message: string): never { throw new AutomationAdapterError(message); }
function complete(more: unknown) { if (more) fail('The 100-record safety bound or incomplete pagination prevents a reliable check. Narrow the destination before brewing.'); }
const exact = (body: string, marker: string) => body.replaceAll('\r\n', '\n').split('\n').includes(marker);

// Every network target is fixed. Never follow provider next_page.uri, board URLs,
// tenant domains, callback region/issuer, or arbitrary GraphQL supplied by a user.
async function api(provider: Provider, tokens: Tokens, path: string, active: () => void, body?: unknown): Promise<unknown> {
  active();
  const token = z.string().min(1).max(16_000).regex(/^[^\s\x00-\x1f\x7f]+$/).parse(tokens[provider]);
  const response = await fetch(provider === 'asana' ? `https://app.asana.com/api/1.0/${path}` : 'https://api.monday.com/v2', {
    method: body === undefined ? 'GET' : 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(provider === 'monday' ? { 'API-Version': '2026-10' } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  active();
  if (!response.ok) fail(`${provider === 'asana' ? 'Asana' : 'monday'} access or write could not be confirmed. Check permissions and the destination before retrying; no automatic retry was made.`);
  const value: unknown = await response.json(); active();
  if (provider === 'monday') {
    const envelope = z.object({ data: z.unknown(), errors: z.array(z.unknown()).optional() }).parse(value);
    if (!envelope.data || envelope.errors?.length) fail('monday returned incomplete data or a partial write. Check the destination before taking a fresh preview.');
    return envelope.data;
  }
  return value;
}
const gql = (tokens: Tokens, active: () => void, query: string, variables = {}) => api('monday', tokens, '', active, { query, variables });
async function account(tokens: Tokens, active: () => void) {
  return z.object({ account: z.object({ id: gid, slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/) }) }).parse(await gql(tokens, active, 'query PotionAccount { account { id slug } }')).account;
}
function mondayUrl(value: string, account: { slug: string }, board: string, item?: string) {
  const url = new URL(value);
  if (!automationLink(value) || url.hostname !== `${account.slug}.monday.com` || url.pathname !== `/boards/${board}${item ? `/pulses/${item}` : ''}`) fail('monday did not confirm a canonical link for the approved account and resource.');
  return url.href;
}
function asanaDestination(id: string) {
  const parts = z.tuple([gid, z.union([gid, z.literal('0')]), gid]).parse(id.split(':'));
  return { workspace: parts[0], team: parts[1], project: parts[2] };
}
function mondayDestination(id: string) {
  const parts = z.tuple([gid, z.union([gid, z.literal('0')]), gid, key, key]).parse(id.split(':'));
  return { account: parts[0], workspace: parts[1], board: parts[2], group: parts[3], column: parts[4] };
}
export async function taskResources(provider: Provider, tokens: Tokens, active: () => void): Promise<Resource[]> {
  const result: Resource[] = [];
  if (provider === 'asana') {
    const workspaces = z.object({ data: z.array(z.object({ gid, name })).max(100), ...page }).parse(await api(provider, tokens, 'workspaces?limit=100', active));
    complete(workspaces.next_page);
    let scanned = 0;
    for (const workspace of workspaces.data) {
      const projects = z.object({ data: z.array(projectSchema).max(100), ...page }).parse(await api(provider, tokens, `projects?workspace=${workspace.gid}&archived=false&limit=100&opt_fields=${projectFields}`, active));
      complete(projects.next_page); scanned += projects.data.length; complete(scanned > 100);
      for (const project of projects.data) {
        if (project.archived || project.workspace.gid !== workspace.gid) continue;
        result.push({ id: `${workspace.gid}:${project.team?.gid ?? '0'}:${project.gid}`, title: clean(`${workspace.name} / ${project.name}`).slice(0, 500), url: `https://app.asana.com/0/${project.gid}/list` });
      }
    }
  } else {
    const identity = await account(tokens, active);
    const boards = z.object({ boards: z.array(boardSchema).max(100) }).parse(await gql(tokens, active, `query PotionBoards { boards(limit: 100, page: 1, state: active) { ${boardFields} } }`)).boards;
    if (boards.length === 100) {
      const next = z.object({ boards: z.array(z.unknown()).max(100) }).parse(await gql(tokens, active, 'query PotionMoreBoards { boards(limit: 100, page: 2, state: active) { id } }'));
      complete(next.boards.length);
    }
    for (const board of boards) {
      if (board.state !== 'active' || board.access_level !== 'edit') continue;
      const url = mondayUrl(board.url, identity, board.id);
      for (const group of board.groups.filter(activeGroup)) {
        for (const column of board.columns.filter((column) => column.type === 'long_text' && !column.archived)) {
          result.push({ id: `${identity.id}:${board.workspace_id ?? '0'}:${board.id}:${group.id}:${column.id}`, title: clean(`${board.name} / ${group.title} / ${column.title} (long text)`).slice(0, 500), url });
          complete(result.length > 100);
        }
      }
    }
  }
  return result;
}
export async function verifyTaskDestination(provider: Provider, id: string, tokens: Tokens, active: () => void) {
  if (provider === 'asana') {
    const dest = asanaDestination(id);
    const project = z.object({ data: projectSchema }).parse(await api(provider, tokens, `projects/${dest.project}?opt_fields=${projectFields}`, active)).data;
    if (project.gid !== dest.project || project.archived || project.workspace.gid !== dest.workspace || (project.team?.gid ?? '0') !== dest.team) fail('The approved Asana project, workspace or team changed. Take a fresh preview.');
    return;
  }
  const dest = mondayDestination(id);
  const identity = await account(tokens, active);
  if (identity.id !== dest.account) fail('The monday account changed. Take a fresh preview.');
  const boards = z.object({ boards: z.array(boardSchema).length(1) }).parse(await gql(tokens, active, `query PotionBoard($ids: [ID!]!) { boards(ids: $ids, state: active) { ${boardFields} } }`, { ids: [dest.board] })).boards;
  const board = boards[0];
  if (board.id !== dest.board || (board.workspace_id ?? '0') !== dest.workspace || board.state !== 'active' || board.access_level !== 'edit' || !board.groups.some((group) => group.id === dest.group && activeGroup(group)) || !board.columns.some((column) => column.id === dest.column && column.type === 'long_text' && !column.archived)) fail('The approved monday workspace, board, group or long-text schema changed. Take a fresh preview.');
  mondayUrl(board.url, identity, board.id);
}
export async function matchTask(provider: Provider, destinationId: string, item: AutomationItem, tokens: Tokens, active: () => void): Promise<Resource | undefined> {
  await verifyTaskDestination(provider, destinationId, tokens, active);
  if (provider === 'asana') {
    const dest = asanaDestination(destinationId);
    // Not premium workspace search: enumerate the bounded selected project,
    // including completed tasks. Require complete pagination BEFORE any match.
    const tasks = z.object({ data: z.array(z.object({ gid })).max(100), ...page }).parse(await api(provider, tokens, `projects/${dest.project}/tasks?limit=100&opt_fields=gid`, active));
    complete(tasks.next_page);
    let found: Resource | undefined;
    for (const reference of tasks.data) {
      const task = z.object({ data: taskSchema }).parse(await api(provider, tokens, `tasks/${reference.gid}?opt_fields=${taskFields}`, active)).data;
      if (task.gid !== reference.gid || task.workspace.gid !== dest.workspace || !task.projects.some((project) => project.gid === dest.project)) fail('An Asana task changed destination or became inaccessible. Take a fresh preview.');
      if (exact(task.notes, item.marker)) found ??= { id: task.gid, title: displayName(task.name, `Asana task ${task.gid}`), url: `https://app.asana.com/0/${dest.project}/${task.gid}` };
    }
    return found;
  }
  const dest = mondayDestination(destinationId);
  const identity = await account(tokens, active);
  if (identity.id !== dest.account) fail('The monday account changed.');
  const data = z.object({ boards: z.array(z.object({ id: gid, items_page: z.object({ cursor: z.string().nullable(), items: z.array(mondayItem).max(100) }) })).length(1) }).parse(await gql(tokens, active, `query PotionItems($ids: [ID!]!) { boards(ids: $ids, state: active) { id items_page(limit: 100) { cursor items { ${mondayItemFields} } } } }`, { ids: [dest.board] })).boards[0];
  if (data.id !== dest.board) fail('The monday duplicate destination changed.');
  complete(data.items_page.cursor);
  let found: Resource | undefined;
  for (const candidate of data.items_page.items) {
    if (!candidate.state || !candidate.board || !candidate.group) fail('monday did not confirm an item’s state, board and group. Take a fresh preview.');
    if (candidate.board.id !== dest.board) fail('monday returned an item from another board.');
    if (candidate.state !== 'active' || candidate.group.id !== dest.group) continue;
    const columns = candidate.column_values.filter((column) => column.id === dest.column && column.type === 'long_text');
    const stored = columns[0]?.text;
    if (columns.length !== 1 || typeof stored !== 'string') fail('The approved monday long-text content is inaccessible. Take a fresh preview after checking column permissions.');
    if (exact(stored, item.marker)) {
      found ??= { id: candidate.id, title: displayName(candidate.name, `monday item ${candidate.id}`), url: mondayUrl(candidate.url, identity, dest.board, candidate.id) };
    }
  }
  return found;
}
export async function createTask(provider: Provider, destinationId: string, item: AutomationItem, tokens: Tokens, active: () => void): Promise<Resource> {
  if (!item.body.startsWith(`${item.marker}\n\n`)) fail('The approved atomic body marker changed. Take a fresh preview.');
  if (provider === 'monday' && item.body.length > 2000) fail('The approved content exceeds monday’s 2,000-character long-text limit. Nothing was truncated or written.');
  await verifyTaskDestination(provider, destinationId, tokens, active);
  if (provider === 'asana') {
    const dest = asanaDestination(destinationId);
    const task = z.object({ data: taskSchema }).parse(await api(provider, tokens, `tasks?opt_fields=${taskFields}`, active, { data: { workspace: dest.workspace, projects: [dest.project], name: item.title, notes: item.body } })).data;
    if (task.workspace.gid !== dest.workspace || task.projects.length !== 1 || task.projects[0].gid !== dest.project || task.notes !== item.body || task.name !== item.title) fail('Asana did not confirm the exact approved project, workspace and content. Check Asana before retrying.');
    return { id: task.gid, title: task.name, url: `https://app.asana.com/0/${dest.project}/${task.gid}` };
  }
  const dest = mondayDestination(destinationId);
  const identity = await account(tokens, active);
  // Tie the suffix to the exact supported source marker, not a caller-chosen
  // label. Gmail's original identity requirement remains unchanged.
  const gmail = /^[a-f0-9]{1,64}$/i.test(item.id) && item.marker === `PotionDex gmail-monday-items: ${item.id}`;
  const slack = /^[CG][A-Z0-9]{2,30}:\d{10}\.\d{6}$/.test(item.id) && item.marker === `PotionDex slack-monday-intake: ${item.id}`;
  if (identity.id !== dest.account || (!gmail && !slack) || !item.title.endsWith(` [${gmail ? 'Gmail' : 'Slack'} ${item.id}]`)) fail('The approved monday account or atomic marker changed.');
  // Content AND marker are atomic with creation, never a follow-up create_update.
  // No default group, default columns, status, labels, dates, people or assignees.
  const created = z.object({ create_item: mondayItem }).parse(await gql(tokens, active, `mutation PotionCreateItem($board: ID!, $group: String!, $name: String!, $columns: JSON!) { create_item(board_id: $board, group_id: $group, item_name: $name, column_values: $columns, create_labels_if_missing: false) { ${mondayItemFields} } }`, {
    board: dest.board, group: dest.group, name: item.title, columns: JSON.stringify({ [dest.column]: { text: item.body } }),
  })).create_item;
  const confirmed = created.column_values.filter((column) => column.id === dest.column && column.type === 'long_text');
  if (created.board?.id !== dest.board || created.group?.id !== dest.group || created.state !== 'active' || created.name !== item.title || confirmed.length !== 1 || confirmed[0].text !== item.body) fail('monday did not confirm the exact approved board, group, title and atomic content. Check monday before retrying.');
  return { id: created.id, title: created.name, url: mondayUrl(created.url, identity, dest.board, created.id) };
}