import { NextRequest, NextResponse } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { getDb, notifyInterest } from '@tinyops/db';
import { eq, and } from 'drizzle-orm';

export async function POST(request: NextRequest) {
  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET });
  if (!token?.sub) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  if (!body?.feature || typeof body.feature !== 'string') {
    return NextResponse.json({ error: 'Missing feature' }, { status: 400 });
  }

  const email = body.email || token.email;
  if (!email || typeof email !== 'string') {
    return NextResponse.json({ error: 'Missing email' }, { status: 400 });
  }

  const db = getDb();
  const userId = token.sub;
  const feature = body.feature.slice(0, 64);

  const existing = await db
    .select({ id: notifyInterest.id })
    .from(notifyInterest)
    .where(and(eq(notifyInterest.userId, userId), eq(notifyInterest.feature, feature)))
    .limit(1);

  if (existing.length > 0) {
    return NextResponse.json({ success: true, alreadyRegistered: true });
  }

  await db.insert(notifyInterest).values({
    userId,
    feature,
    email,
  });

  return NextResponse.json({ success: true });
}
