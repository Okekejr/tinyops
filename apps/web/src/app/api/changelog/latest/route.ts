import { getLatestEntry } from '@/lib/changelog';

export const dynamic = 'force-static';

export async function GET() {
  const entry = await getLatestEntry();

  if (!entry) {
    return Response.json(null, {
      headers: {
        'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      },
    });
  }

  const { body: _body, ...meta } = entry;
  return Response.json(meta, {
    headers: {
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
