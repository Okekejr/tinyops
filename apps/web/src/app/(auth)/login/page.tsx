import { Suspense } from 'react';
import { isGitHubOAuthConfigured } from '@/env';
import { LoginForm } from './_components/login-form';

export default function LoginPage() {
  return (
    <Suspense fallback={
      <div className="animate-pulse text-sm text-content-tertiary">Loading...</div>
    }>
      <LoginForm githubEnabled={isGitHubOAuthConfigured()} />
    </Suspense>
  );
}
