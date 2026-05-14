import { getAllEntries } from '@/lib/changelog';

export const dynamic = 'force-static';

export async function GET() {
  const entries = await getAllEntries();
  const baseUrl = 'https://tinyops.cc';

  const items = entries
    .map(
      (entry) => `    <item>
      <title>${escapeXml(entry.title)}</title>
      <link>${baseUrl}/changelog#${entry.slug}</link>
      <description>${escapeXml(entry.summary)}</description>
      <category>${entry.category}</category>
      <pubDate>${new Date(entry.date + 'T00:00:00Z').toUTCString()}</pubDate>
      <guid isPermaLink="true">${baseUrl}/changelog#${entry.slug}</guid>
    </item>`
    )
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>TinyOps Changelog</title>
    <link>${baseUrl}/changelog</link>
    <description>Product updates, improvements, and fixes for TinyOps.</description>
    <language>en</language>
    <lastBuildDate>${entries[0] ? new Date(entries[0].date + 'T00:00:00Z').toUTCString() : new Date().toUTCString()}</lastBuildDate>
    <atom:link href="${baseUrl}/changelog/rss.xml" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
