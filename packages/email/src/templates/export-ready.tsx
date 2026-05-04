import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface ExportReadyProps {
  orgName: string;
  fileName: string;
  fileSize: string;
  downloadUrl: string;
  expiresAt: string;
  unsubscribeUrl?: string | null;
}

export function ExportReady({
  orgName,
  fileName,
  fileSize,
  downloadUrl,
  expiresAt,
  unsubscribeUrl,
}: ExportReadyProps) {
  return (
    <Layout
      preview={`Your data export for ${orgName} is ready to download`}
      unsubscribeUrl={unsubscribeUrl}
      category="team_updates"
    >
      <StatusIndicator status="success" label="Export ready" />

      <Text style={text.h1}>Your data export is ready</Text>
      <Text style={text.body}>
        Your data export for <strong>{orgName}</strong> is ready to download.
      </Text>

      <DataCard>
        <InfoRow label="File" value={fileName} />
        <InfoRow label="Size" value={fileSize} />
        <InfoRow label="Expires" value={expiresAt} last />
      </DataCard>

      <CtaButton href={downloadUrl}>Download Export</CtaButton>

      <Text style={text.bodySmall}>
        After expiry, you can request a new export from Settings.
      </Text>
    </Layout>
  );
}

ExportReady.PreviewProps = {
  orgName: 'Acme Corp',
  fileName: 'tinyops-acme-corp-2026-05-04.zip',
  fileSize: '2.3 MB',
  downloadUrl: 'https://tinyops.cc/settings?tab=danger&export=abc123',
  expiresAt: 'May 11, 2026',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies ExportReadyProps;

export default ExportReady;
