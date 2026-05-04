import { getLatestEntry } from '@/lib/changelog';

export const dynamic = 'force-static';

export async function GET() {
  const entry = await getLatestEntry();

  if (!entry) {
    return Response.json(null);
  }

  const { body: _body, ...meta } = entry;
  return Response.json(meta);
}
