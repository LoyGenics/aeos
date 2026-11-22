import { CircleAlert, Compass } from 'lucide-react';
import { isRouteErrorResponse, useRouteError } from 'react-router';
import { ButtonLink } from '../../components/Button';
import { EmptyState } from '../../components/States';
import { useDocumentTitle } from '../../lib/useDocumentTitle';

export function NotFoundPage() {
  useDocumentTitle('Not found');
  return (
    <EmptyState
      icon={<Compass size={20} />}
      title="Page not found"
      description="This address does not match any page in the Human Manager."
      actions={<ButtonLink to="/">Go to Enterprise Overview</ButtonLink>}
    />
  );
}

export function RouteErrorBoundary() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : 'An unexpected error occurred.';
  return (
    <div role="alert">
      <EmptyState
        icon={<CircleAlert size={20} />}
        title="This page failed to render"
        description={message}
        actions={<ButtonLink to="/">Go to Enterprise Overview</ButtonLink>}
      />
    </div>
  );
}
