import { NextResponse } from 'next/server';
import { unstable_cache } from 'next/cache';
import { getDb, waitlist } from '@tinyops/db';
import { count } from 'drizzle-orm';

const getCachedCount = unstable_cache(
  async () => {
    const db = getDb();
    const [{ value: totalCount }] = await db.select({ value: count() }).from(waitlist);
    return totalCount;
  },
  ['waitlist-count'],
  { revalidate: 60 },
);

export async function GET() {
  try {
    const totalCount = await getCachedCount();
    return NextResponse.json(
      { count: totalCount },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        },
      },
    );
  } catch (err) {
    console.error('[waitlist] Count query failed', { err });
    return NextResponse.json({ count: null }, { status: 500 });
  }
}
