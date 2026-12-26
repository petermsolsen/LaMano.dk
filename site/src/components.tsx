import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from './api';
import { useApp } from './app-context';

/** Renders the only two tags our own texts use: <br> and <em>. */
export function Rich({ text }: { text: string }) {
  return text.split(/(<br>|<em>.*?<\/em>)/).map((part, i) => {
    if (part === '<br>') return <br key={i} />;
    if (part.startsWith('<em>')) return <em key={i}>{part.slice(4, -5)}</em>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

export function BookButton({ children }: { children?: ReactNode }) {
  const { t } = useApp();
  return (
    <Link className="btn" to="/book">
      {children ?? t('Book a moment ↗')}
    </Link>
  );
}

export function Loading() {
  const { t } = useApp();
  return (
    <section className="auth panel" role="status">
      {t('Loading…', 'Indlæser…')}
    </section>
  );
}

export function LoginNeeded({ staff = false }: { staff?: boolean }) {
  const { t } = useApp();
  return (
    <section className="auth panel">
      <h2>{staff ? t('Staff login required.', 'Log ind med en personalekonto.') : t('Please log in.')}</h2>
      <Link className="btn" to="/login">
        {t('Log in')}
      </Link>
    </section>
  );
}

/** Loads a page's data, and again when the language changes or `reload` is called. */
export function useData<T>(path: string | null) {
  const { fail, language } = useApp();
  const [data, setData] = useState<T | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (path === null) return;
    let current = true;
    api<T>(path).then(
      (result) => current && setData(result),
      (error) => current && fail(error),
    );
    return () => {
      current = false;
    };
  }, [path, language, round, fail]);

  return { data, reload: () => setRound((n) => n + 1) };
}
