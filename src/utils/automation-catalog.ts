import type { AutomationProvider } from './automation-adapters';

// Public metadata only. The type-only import never bundles server adapters or credentials.
export type Automation = {
  id: string;
  title: string;
  tagline: string;
  sourceProvider: AutomationProvider;
  destinationProvider: AutomationProvider;
  sourceLabel: string;
  destinationLabel: string;
  writeLabel: string;
  defaultDate: 'today' | 'tomorrow';
  dateMode?: 'none';
  permissions: string[];
};

export const automations: Automation[] = [
  {
    id: 'slack-linear-intake', title: 'Chatter → Checklists',
    tagline: 'Turn today’s channel chatter into a tidy, reviewed issue list.',
    sourceProvider: 'slack', destinationProvider: 'linear',
    sourceLabel: 'Slack channel', destinationLabel: 'Linear team', writeLabel: 'Create reviewed issues',
    defaultDate: 'today',
    permissions: ['Reads channels, messages, and member names you can access', 'Creates reviewed Linear issues; Linear’s write grant also permits other account changes'],
  },
  {
    id: 'github-slack-digest', title: 'Ship Happens',
    tagline: 'Give your team a little digest of what shipped today.',
    sourceProvider: 'github', destinationProvider: 'slack',
    sourceLabel: 'GitHub repository', destinationLabel: 'Slack channel', writeLabel: 'Post reviewed digest',
    defaultDate: 'today',
    permissions: ['PotionDex only reads repositories, pull requests, and releases; GitHub’s classic repo grant also permits repository writes', 'Posts the reviewed digest as your Slack user'],
  },
  {
    id: 'calendar-notion-prep', title: 'Tomorrow, Tamed',
    tagline: 'Give tomorrow’s meetings a cozy landing spot in Notion.',
    sourceProvider: 'calendar', destinationProvider: 'notion',
    sourceLabel: 'Google Calendar', destinationLabel: 'Notion page', writeLabel: 'Create reviewed prep pages',
    defaultDate: 'tomorrow',
    permissions: ['Reads calendars and events; cannot change your calendar', 'Reads shared Notion pages and creates reviewed child pages'],
  },
  {
    id: 'gmail-notion-inbox', title: 'Inbox → Little Wins',
    tagline: 'Turn today’s inbox into a few manageable little wins.',
    sourceProvider: 'gmail', destinationProvider: 'notion',
    sourceLabel: 'Gmail inbox', destinationLabel: 'Notion page', writeLabel: 'Create reviewed inbox pages',
    defaultDate: 'today',
    dateMode: 'none',
    permissions: ['Reads mail; this connection requests no mail-writing permissions', 'Reads shared Notion pages and creates reviewed child pages'],
  },
  {
    id: 'hubspot-gmail-followup', title: 'Follow-Up Garden',
    tagline: 'Nurture your deals with follow-up drafts you can review.',
    sourceProvider: 'hubspot', destinationProvider: 'gmail',
    sourceLabel: 'HubSpot pipeline', destinationLabel: 'Gmail drafts', writeLabel: 'Create reviewed drafts',
    defaultDate: 'today',
    permissions: ['Reads deals, pipelines, and associated contacts; cannot change your CRM', 'Reads mail and creates drafts only in PotionDex; Google’s compose grant also permits sending'],
  },
  {
    id: 'gmail-linear-tasks', title: 'Starred → Started',
    tagline: 'Give starred mail a reviewed starting point in Linear.',
    sourceProvider: 'gmail', destinationProvider: 'linear',
    sourceLabel: 'Gmail starred or personal label', destinationLabel: 'Linear team', writeLabel: 'Create reviewed issues',
    defaultDate: 'today', dateMode: 'none',
    permissions: ['Reads mail; this connection requests no mail-writing permissions', 'Creates reviewed Linear issues; Linear’s write grant also permits other account changes'],
  },
  {
    id: 'gmail-asana-tasks', title: 'Starred → Started · Asana',
    tagline: 'Give starred mail a factual, reviewed home in Asana.',
    sourceProvider: 'gmail', destinationProvider: 'asana',
    sourceLabel: 'Gmail starred or personal label', destinationLabel: 'Asana workspace / project', writeLabel: 'Create reviewed tasks',
    defaultDate: 'today', dateMode: 'none',
    permissions: ['Reads mail only; Gmail stays unchanged', 'Reads workspaces, projects and tasks; creates reviewed tasks. Asana’s task-write grant also permits changes to existing tasks'],
  },
  {
    id: 'gmail-monday-items', title: 'Starred → Started · monday',
    tagline: 'Give starred mail a factual, reviewed home on your board.',
    sourceProvider: 'gmail', destinationProvider: 'monday',
    sourceLabel: 'Gmail starred or personal label', destinationLabel: 'monday board / group / long-text column', writeLabel: 'Create reviewed items',
    defaultDate: 'today', dateMode: 'none',
    permissions: ['Reads mail only; Gmail stays unchanged', 'Reads account and board structure; creates reviewed items with one chosen long-text column. monday’s board-write grant permits broader changes'],
  },
  {
    id: 'slack-asana-intake', title: 'Chatter → Checklists · Asana',
    tagline: 'Give selected channel chatter a factual, reviewed home in Asana.',
    sourceProvider: 'slack', destinationProvider: 'asana',
    sourceLabel: 'Slack channel', destinationLabel: 'Asana workspace / team / project', writeLabel: 'Create reviewed tasks',
    defaultDate: 'today',
    permissions: ['Reads channels, messages, and member names you can access; never posts to Slack', 'Reads workspaces, projects and tasks; creates reviewed tasks. Asana’s task-write grant also permits changes to existing tasks'],
  },
  {
    id: 'slack-monday-intake', title: 'Chatter → Checklists · monday',
    tagline: 'Give selected channel chatter a factual, reviewed home on your board.',
    sourceProvider: 'slack', destinationProvider: 'monday',
    sourceLabel: 'Slack channel', destinationLabel: 'monday board / group / long-text column', writeLabel: 'Create reviewed items',
    defaultDate: 'today',
    permissions: ['Reads channels, messages, and member names you can access; never posts to Slack', 'Reads account and board structure; creates reviewed items with one chosen long-text column. monday’s board-write grant permits broader changes'],
  },
];

export function getAutomation(id: string): Automation | undefined {
  return automations.find((automation) => automation.id === id);
}

export function hostedPath(id: string): string | undefined {
  if (id === 'linear-notion-inbox') return '/private/linear-notion';
  const automation = getAutomation(id);
  return automation ? `/private/brew/${automation.id}` : undefined;
}