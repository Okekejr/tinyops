import { signOut } from 'next-auth/react';
import { ApiError } from './api-client';

let redirecting = false;

export function handleSessionExpired(error: unknown): boolean {
  if (redirecting) return true;
  if (error instanceof ApiError && (error.code === 'SESSION_EXPIRED' || error.status === 401)) {
    redirecting = true;
    signOut({ callbackUrl: '/auth/signin?reason=expired' });
    return true;
  }
  return false;
}
