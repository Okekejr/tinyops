import { useMDXComponents as getDocsMDXComponents } from 'nextra-theme-docs';
import { ApiEndpoint } from './src/components/api-endpoint';
import { IntegrationBadge } from './src/components/integration-badge';

const docsComponents = getDocsMDXComponents({
  ApiEndpoint,
  IntegrationBadge,
});

export const useMDXComponents = (components: Record<string, unknown> = {}) => ({
  ...docsComponents,
  ...components,
});
