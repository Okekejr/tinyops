import { getHighlightedEntries } from '@/lib/changelog';

export const dynamic = 'force-static';

export async function GET() {
  const entries = await getHighlightedEntries(10);

  const filtered = entries
    .filter((e) => e.category === 'feature' || e.category === 'integration')
    .slice(0, 3);

  const meta = filtered.map(({ body: _body, ...rest }) => rest);
  return Response.json(meta);
}
