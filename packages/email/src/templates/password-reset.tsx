import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text } from '../components/styles';

export interface PasswordResetProps {
  resetUrl: string;
  expiresIn: string;
}

export function PasswordReset({ resetUrl, expiresIn }: PasswordResetProps) {
  return (
    <Layout preview="Reset your TinyOps password">
      <Text style={text.h1}>Reset your password</Text>
      <Text style={text.body}>
        We received a request to reset the password for your TinyOps account.
      </Text>

      <CtaButton href={resetUrl} showUrl>Reset password</CtaButton>

      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '0 0 0 0' }}>
        This link expires in {expiresIn}.
      </Text>

      <Divider />

      <Text style={text.bodySmall}>
        Didn&apos;t request this? You can safely ignore this email. Your password
        won&apos;t be changed.
      </Text>
    </Layout>
  );
}

PasswordReset.PreviewProps = {
  resetUrl: 'https://tinyops.cc/reset-password?token=abc123def456',
  expiresIn: '1 hour',
} satisfies PasswordResetProps;

export default PasswordReset;
