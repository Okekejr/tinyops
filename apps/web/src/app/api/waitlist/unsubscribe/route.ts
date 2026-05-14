import { NextRequest, NextResponse } from 'next/server';
import { getDb, waitlist } from '@tinyops/db';
import { eq } from 'drizzle-orm';

const unsubIpMap = new Map<string, { count: number; resetAt: number }>();
const UNSUB_RATE_LIMIT = 10;
const UNSUB_WINDOW_MS = 3_600_000; // 1 hour
const MAP_SIZE_LIMIT = 5_000;

function checkUnsubRateLimit(ip: string): boolean {
  if (unsubIpMap.size > MAP_SIZE_LIMIT) {
    unsubIpMap.clear();
  }
  const now = Date.now();
  const entry = unsubIpMap.get(ip);
  if (!entry || now > entry.resetAt) {
    unsubIpMap.set(ip, { count: 1, resetAt: now + UNSUB_WINDOW_MS });
    return true;
  }
  if (entry.count >= UNSUB_RATE_LIMIT) return false;
  entry.count++;
  return true;
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token');

  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    return NextResponse.redirect(new URL('/waitlist', req.url));
  }

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (!checkUnsubRateLimit(ip)) {
    return NextResponse.redirect(new URL('/waitlist', req.url));
  }

  try {
    const db = getDb();
    const deleted = await db
      .delete(waitlist)
      .where(eq(waitlist.unsubscribeToken, token))
      .returning({ email: waitlist.email });

    if (deleted.length > 0) {
      const removedEmail = deleted[0].email;
      const audienceId = process.env.RESEND_WAITLIST_AUDIENCE_ID;
      const apiKey = process.env.RESEND_API_KEY ?? process.env.EMAIL_API_KEY;
      if (audienceId && apiKey) {
        fetch(`https://api.resend.com/audiences/${audienceId}/contacts/${encodeURIComponent(removedEmail)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${apiKey}` },
        }).then((res) => {
          if (!res.ok) console.error('[waitlist] Resend Audience removal failed', { status: res.status });
        }).catch((err) => {
          console.error('[waitlist] Failed to remove from Resend Audience', { err });
        });
      }
    }

    return NextResponse.redirect(new URL('/waitlist?unsubscribed=true', req.url));
  } catch (err) {
    console.error('[waitlist] Unsubscribe failed', { err });
    return NextResponse.redirect(new URL('/waitlist', req.url));
  }
}
