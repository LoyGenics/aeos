import { CircleAlert } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { isApiError, isUnavailableError } from '../api/client';
import { useSignIn } from '../api/queries';
import { Button } from '../components/Button';
import fieldStyles from '../components/Field.module.css';
import { ThemeSwitcher } from '../components/ThemeSwitcher';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import styles from './SignInScreen.module.css';

export function BrandMark() {
  return (
    <span className={styles.mark} aria-hidden>
      <svg viewBox="0 0 32 32" width="20" height="20">
        <path
          d="M9 23 16 8l7 15M11.8 17.5h8.4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

function signInErrorMessage(error: unknown): string {
  if (isApiError(error, 401)) return error.problem.detail ?? 'The email or password is incorrect.';
  if (isApiError(error, 429))
    return error.problem.detail ?? 'Too many sign-in attempts. Wait a few minutes and try again.';
  if (isApiError(error, 422)) return error.problem.detail ?? 'Check the highlighted fields.';
  if (isApiError(error, 403))
    return 'Your session security token expired. Reload the page and sign in again.';
  if (isUnavailableError(error)) return 'The AEOS Core API is unavailable. Try again shortly.';
  return 'Sign-in failed. Try again.';
}

function fieldErrors(error: unknown, field: 'email' | 'password'): string | undefined {
  if (!isApiError(error, 422)) return undefined;
  return error.problem.errors?.[field]?.join(' ');
}

export function SignInScreen() {
  useDocumentTitle('Sign in');
  const signIn = useSignIn();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const emailId = useId();
  const passwordId = useId();
  const emailErrorId = useId();
  const passwordErrorId = useId();

  const emailError = fieldErrors(signIn.error, 'email');
  const passwordError = fieldErrors(signIn.error, 'password');

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (signIn.isPending) return;
    signIn.mutate({ email: email.trim(), password });
  };

  return (
    <div className={styles.screen}>
      <main className={styles.center}>
        <div className={styles.card}>
          <div className={styles.brand}>
            <BrandMark />
            <span className={styles.brandText}>
              <span className={styles.brandName}>AEOS</span>
              <span className={styles.brandSub}>Human Manager</span>
            </span>
          </div>
          <div>
            <h1 className={styles.title}>Sign in</h1>
            <p className={styles.subtitle}>Use your AEOS manager account.</p>
          </div>
          <form className={styles.form} onSubmit={onSubmit} noValidate>
            {signIn.isError ? (
              <div className={styles.alert} role="alert">
                <CircleAlert aria-hidden size={16} />
                <span>{signInErrorMessage(signIn.error)}</span>
              </div>
            ) : null}
            <div className={fieldStyles.field}>
              <label htmlFor={emailId} className={fieldStyles.label}>
                Email
              </label>
              <input
                id={emailId}
                className={fieldStyles.input}
                type="email"
                name="email"
                autoComplete="username"
                inputMode="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-invalid={emailError ? true : undefined}
                aria-describedby={emailError ? emailErrorId : undefined}
              />
              {emailError ? (
                <p id={emailErrorId} className={fieldStyles.error}>
                  {emailError}
                </p>
              ) : null}
            </div>
            <div className={fieldStyles.field}>
              <label htmlFor={passwordId} className={fieldStyles.label}>
                Password
              </label>
              <input
                id={passwordId}
                className={fieldStyles.input}
                type="password"
                name="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                aria-invalid={passwordError ? true : undefined}
                aria-describedby={passwordError ? passwordErrorId : undefined}
              />
              {passwordError ? (
                <p id={passwordErrorId} className={fieldStyles.error}>
                  {passwordError}
                </p>
              ) : null}
            </div>
            <Button type="submit" variant="primary" block disabled={signIn.isPending || !email.trim() || !password}>
              {signIn.isPending ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
        </div>
      </main>
      <footer className={styles.footer}>
        <span>AEOS — AI Enterprise Operating System</span>
        <div className={styles.themeWrap}>
          <ThemeSwitcher />
        </div>
      </footer>
    </div>
  );
}

export function SplashScreen({ label }: { label: string }) {
  return (
    <div className={styles.splash} role="status" aria-live="polite">
      {label}
    </div>
  );
}
