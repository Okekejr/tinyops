import { Logo } from '@/components/logo';

export default function NotFound() {
  return (
    <div className="not-found-page">
      <Logo size="md" />
      <h1 className="not-found-title">Page not found</h1>
      <p className="not-found-description">
        The page you are looking for does not exist or has been moved.
      </p>
      <div className="not-found-actions">
        <a href="/" className="not-found-link-primary">
          Back to docs
        </a>
        <a href="/getting-started/quickstart" className="not-found-link-secondary">
          Quickstart guide
        </a>
      </div>
    </div>
  );
}
