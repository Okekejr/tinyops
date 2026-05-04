export type ChangelogCategory = 'feature' | 'improvement' | 'fix' | 'integration' | 'security';

export interface ChangelogEntry {
  slug: string;
  title: string;
  date: string;
  category: ChangelogCategory;
  summary: string;
  highlight: boolean;
  featureUrl: string;
  image: string | null;
  body: string;
}

export interface ChangelogMonth {
  month: string;
  entries: ChangelogEntry[];
}
