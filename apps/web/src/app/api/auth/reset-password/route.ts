import { NextRequest, NextResponse } from 'next/server';
import { hash } from 'bcryptjs';
import { getDb, users, passwordResetTokens } from '@tinyops/db';
import { eq, and } from 'drizzle-orm';
import { PASSWORD_MIN_LENGTH } from '@/lib/auth-constants';

export async function POST(request: NextRequest) {
  let token: string;
  let password: string;

  try {
    const body = await request.json();
    token = body.token;
    password = body.password;
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  if (!token || typeof token !== 'string' || token.length !== 43) {
    return NextResponse.json({ error: 'Invalid token format' }, { status: 400 });
  }

  if (!password || password.length < PASSWORD_MIN_LENGTH) {
    return NextResponse.json(
      { error: `Password must be at least ${PASSWORD_MIN_LENGTH} characters` },
      { status: 400 }
    );
  }

  const db = getDb();

  const [resetToken] = await db
    .select()
    .from(passwordResetTokens)
    .where(eq(passwordResetTokens.token, token))
    .limit(1);

  if (!resetToken) {
    return NextResponse.json({ error: 'Invalid reset link', code: 'TOKEN_INVALID' }, { status: 400 });
  }

  if (resetToken.used) {
    return NextResponse.json({ error: 'This link has already been used', code: 'TOKEN_USED' }, { status: 400 });
  }

  if (new Date() > resetToken.expiresAt) {
    return NextResponse.json({ error: 'This link has expired', code: 'TOKEN_EXPIRED' }, { status: 400 });
  }

  const passwordHash = await hash(password, 12);

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, resetToken.userId));

    await tx
      .update(passwordResetTokens)
      .set({ used: true })
      .where(eq(passwordResetTokens.id, resetToken.id));
  });

  return NextResponse.json({ success: true });
}
