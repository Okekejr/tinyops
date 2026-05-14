import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface OauthLoginHelpProps {
  provider: string;
  loginUrl: string;
  appUrl: string;
}

export function OauthLoginHelp({ provider, loginUrl, appUrl }: OauthLoginHelpProps) {
  return (
    <Layout preview={`Sign in to TinyOps with ${provider}`}>
      <Text style={text.h1}>Sign in with {provider}</Text>
      <Text style={text.body}>
        Your TinyOps account is connected to {provider}. No password is needed.
      </Text>

      <CtaButton href={loginUrl}>{`Sign in with ${provider}`}</CtaButton>

      <AlertBox severity="info" title="How to sign in">
        {`Visit ${appUrl}/login and click "Continue with ${provider}" to access your account.`}
      </AlertBox>

      <Text style={text.bodySmall}>
        Didn&apos;t request this? You can safely ignore this email.
      </Text>
    </Layout>
  );
}

OauthLoginHelp.PreviewProps = {
  provider: 'GitHub',
  loginUrl: 'https://tinyops.cc/login',
  appUrl: 'https://tinyops.cc',
} satisfies OauthLoginHelpProps;

export default OauthLoginHelp;
