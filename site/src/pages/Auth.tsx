import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api';
import { useApp } from '../app-context';
import type { User } from '../types';

type Kind = 'login' | 'register' | 'forgot' | 'reset';

const texts: Record<Kind, { heading: string; button: string }> = {
  login: { heading: 'Welcome back.', button: 'Log in →' },
  register: { heading: 'Join LaMano.dk.', button: 'Create account →' },
  forgot: { heading: 'Reset your password.', button: 'Send reset link →' },
  reset: { heading: 'A fresh start.', button: 'Set new password' },
};

/** The reset token arrives after #, so it never reaches a server log. Take it out of the address bar too. */
function takeResetToken(): string {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
  if (token) window.history.replaceState(window.history.state, '', '/reset');
  return token;
}
const resetToken = window.location.pathname === '/reset' ? takeResetToken() : '';

export function Auth({ kind }: { kind: Kind }) {
  const { t, setUser, go, notify, fail, clearMessages } = useApp();
  const [busy, setBusy] = useState(false);
  const newPassword = kind === 'register' || kind === 'reset';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    setBusy(true);
    clearMessages();
    try {
      const answer = await api<{ user?: User; message: string }>(
        `/auth/${kind}`,
        kind === 'reset' ? { ...fields, token: resetToken } : fields,
      );
      if (kind === 'forgot') {
        form.reset();
        notify(answer.message);
      } else if (kind === 'reset') {
        go('/login', answer.message);
      } else {
        setUser(answer.user ?? null);
        go(answer.user?.is_staff ? '/admin' : '/book', answer.message);
      }
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="auth">
      <div className="panel">
        <div className="eyebrow">{t('Your quiet corner')}</div>
        <h2>{t(texts[kind].heading)}</h2>
        <form onSubmit={submit}>
          {kind === 'register' && (
            <>
              <label htmlFor="name">{t('Your name')}</label>
              <input id="name" name="name" required maxLength={150} autoComplete="name" />
            </>
          )}
          {kind !== 'reset' && (
            <>
              <label htmlFor="email">{t('Email')}</label>
              <input id="email" name="email" type="email" required maxLength={254} autoComplete="email" />
            </>
          )}
          {kind !== 'forgot' && (
            <>
              <label htmlFor="password">{t('Password', 'Adgangskode')}</label>
              <input
                id="password"
                name="password"
                type="password"
                required
                minLength={newPassword ? 12 : undefined}
                maxLength={72}
                autoComplete={newPassword ? 'new-password' : 'current-password'}
              />
              {newPassword && <p className="tiny">{t('At least 12 characters.', 'Mindst 12 tegn.')}</p>}
            </>
          )}
          <button className="btn full" type="submit" disabled={busy}>
            {t(texts[kind].button)}
          </button>
        </form>
        <p>
          <Link className="underlined" to={kind === 'login' ? '/signup' : '/login'}>
            {kind === 'login' ? t('Create an account') : t('Back to login')}
          </Link>
          {kind === 'login' && (
            <>
              {' · '}
              <Link className="underlined" to="/forgot">
                {t('Forgot your password?')}
              </Link>
            </>
          )}
        </p>
      </div>
    </section>
  );
}
