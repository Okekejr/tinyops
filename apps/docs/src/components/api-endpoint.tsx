import { cn } from '@/lib/utils';

const METHOD_COLORS = {
  GET: 'method-get',
  POST: 'method-post',
  PUT: 'method-put',
  DELETE: 'method-delete',
  PATCH: 'method-patch',
} as const;

interface ApiEndpointProps {
  method: keyof typeof METHOD_COLORS;
  path: string;
  description: string;
  auth?: boolean;
  children?: React.ReactNode;
}

export function ApiEndpoint({
  method,
  path,
  description,
  auth = true,
  children,
}: ApiEndpointProps) {
  return (
    <div className="api-endpoint">
      <div className="api-endpoint-header">
        <span className={cn('api-method', METHOD_COLORS[method])}>
          {method}
        </span>
        <code className="api-path">{path}</code>
        {auth && <span className="api-auth">Auth required</span>}
      </div>
      <p className="api-description">{description}</p>
      {children}
    </div>
  );
}
