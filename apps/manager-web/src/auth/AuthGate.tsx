import { WifiOff } from 'lucide-react';
import { useSession } from '../api/queries';
import { Button } from '../components/Button';
import { EmptyState } from '../components/States';
import { AppShell } from '../layout/AppShell';
import { SignInScreen, SplashScreen } from './SignInScreen';
import styles from './SignInScreen.module.css';

/**
 * Root of the authenticated app. `GET /api/v1/session` decides what renders:
 * 401 -> sign-in screen (URL is kept, so the user lands where they were going),
 * 200 -> the app shell, anything else -> an API-unavailable screen.
 */
export function AuthGate() {
  const session = useSession();

  if (session.isPending) return <SplashScreen label="Loading AEOS…" />;

  if (session.isError) {
    return (
      <main className={styles.splash}>
        <EmptyState
          icon={<WifiOff size={20} />}
          title="Can’t reach the AEOS Core API"
          description="The Human Manager could not load your session. Check that the core-api service is running, then retry."
          actions={
            <Button onClick={() => void session.refetch()} disabled={session.isFetching}>
              {session.isFetching ? 'Retrying…' : 'Retry'}
            </Button>
          }
        />
      </main>
    );
  }

  if (!session.data) return <SignInScreen />;
  return <AppShell session={session.data} />;
}
