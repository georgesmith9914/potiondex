// Safe response contract shared with the browser. No provider credentials here.
export type NotionPageReference = { id: string; title: string; url: string };

export type BrewIssue = {
  id: string;
  identifier: string;
  title: string;
  url: string;
  status: string;
  action: 'create' | 'skip';
  existingPage?: NotionPageReference;
};

export type BrewPlan = {
  id: string;
  expiresAt: number;
  destination: { id: string; title: string };
  issues: BrewIssue[];
};