import { isGitHubOAuthConfigured } from '@/env';
import { ForgotPasswordForm } from './_components/forgot-password-form';

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm githubEnabled={isGitHubOAuthConfigured()} />;
}
