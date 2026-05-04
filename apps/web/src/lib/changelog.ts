import 'server-only';

import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import { remark } from 'remark';
import remarkHtml from 'remark-html';
import { z } from 'zod';
import type { ChangelogEntry, ChangelogMonth, ChangelogCategory } from './changelog-types';

export type { ChangelogEntry, ChangelogMonth, ChangelogCategory } from './changelog-types';

const CONTENT_DIR = path.join(process.cwd(), 'content/updates');

const changelogEntrySchema = z.object({
  title: z.string().min(1),
  slug: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  category: z.enum(['feature', 'improvement', 'fix', 'integration', 'security']),
  summary: z.string().min(1),
  highlight: z.boolean().default(false),
  featureUrl: z.string().startsWith('/'),
  image: z.string().nullable().default(null),
});

async function renderMarkdown(content: string): Promise<string> {
  const result = await remark().use(remarkHtml, { sanitize: true }).process(content);
  return result.toString();
}

export async function getAllEntries(): Promise<ChangelogEntry[]> {
  if (!fs.existsSync(CONTENT_DIR)) return [];

  const files = fs.readdirSync(CONTENT_DIR).filter((f) => f.endsWith('.md'));
  const entries: ChangelogEntry[] = [];

  for (const file of files) {
    const raw = fs.readFileSync(path.join(CONTENT_DIR, file), 'utf-8');
    const { data, content } = matter(raw);
    if (data.date instanceof Date) {
      data.date = data.date.toISOString().split('T')[0];
    }
    const parsed = changelogEntrySchema.safeParse(data);

    if (!parsed.success) {
      console.warn(`[changelog] Skipping ${file}: ${parsed.error.issues.map((i) => i.message).join(', ')}`);
      continue;
    }

    const body = await renderMarkdown(content);
    entries.push({ ...parsed.data, body });
  }

  return entries.sort((a, b) => b.date.localeCompare(a.date));
}

export async function getLatestEntry(): Promise<ChangelogEntry | null> {
  const entries = await getAllEntries();
  return entries[0] ?? null;
}

export async function getHighlightedEntries(limit: number): Promise<ChangelogEntry[]> {
  const entries = await getAllEntries();
  return entries.filter((e) => e.highlight).slice(0, limit);
}

export async function getEntriesByCategory(category: ChangelogCategory): Promise<ChangelogEntry[]> {
  const entries = await getAllEntries();
  return entries.filter((e) => e.category === category);
}

export function groupByMonth(entries: ChangelogEntry[]): ChangelogMonth[] {
  const groups = new Map<string, ChangelogEntry[]>();

  for (const entry of entries) {
    const date = new Date(entry.date + 'T00:00:00');
    const key = date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const existing = groups.get(key) ?? [];
    existing.push(entry);
    groups.set(key, existing);
  }

  return Array.from(groups, ([month, entries]) => ({ month, entries }));
}
