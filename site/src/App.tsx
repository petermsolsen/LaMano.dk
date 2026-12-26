import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router';
import { api } from './api';
import { AppContext, type AppState } from './app-context';
import { BookButton } from './components';
import { getLanguage, preferredLanguage, setLanguage, translate } from './i18n';
import { About } from './pages/About';
import { Admin } from './pages/Admin';
import { Auth } from './pages/Auth';
import { Book } from './pages/Book';
import { Home } from './pages/Home';
import { MyBookings } from './pages/MyBookings';
import type { Catalog, Language, Session, User } from './types';

const titles: Record<string, string> = {
  '/about': 'About me',
  '/book': 'Book a treatment',
  '/my-bookings': 'My bookings',
};

export function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const [language, setLanguageState] = useState<Language>(() => {
    setLanguage(preferredLanguage());
    return getLanguage();
  });
  const [user, setUser] = useState<User | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [startError, setStartError] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [switching, setSwitching] = useState(false);
  const messages = useRef<HTMLDivElement>(null);
  const keepNotice = useRef(false);
  const t = translate;

  const fail = useCallback((reason: unknown) => {
    setNotice('');
    setError(reason instanceof Error ? reason.message : translate('Something went wrong.'));
  }, []);
  const notify = useCallback((message: string) => {
    setError('');
    setNotice(message);
  }, []);
  const clearMessages = useCallback(() => {
    setError('');
    setNotice('');
  }, []);
  const go = useCallback(
    (to: string, message = '') => {
      keepNotice.current = message !== '';
      setError('');
      setNotice(message);
      navigate(to);
    },
    [navigate],
  );
  const reloadCatalog = useCallback(async () => setCatalog(await api<Catalog>('/catalog')), []);

  const start = useCallback(async () => {
    setStartError(false);
    try {
      const session = await api<Session>('/session');
      setUser(session.user);
      await reloadCatalog();
    } catch {
      setStartError(true);
    }
  }, [reloadCatalog]);

  useEffect(() => void start(), [start]);

  useEffect(() => {
    const expired = () => setUser(null);
    window.addEventListener('session-expired', expired);
    return () => window.removeEventListener('session-expired', expired);
  }, []);

  useEffect(() => {
    if (error || notice) messages.current?.scrollIntoView({ block: 'nearest' });
  }, [error, notice]);

  // A new page starts without the last page's messages, at the top or at its #section.
  const ready = catalog !== null;
  useEffect(() => {
    if (keepNotice.current) keepNotice.current = false;
    else clearMessages();
  }, [location.pathname, clearMessages]);
  useEffect(() => {
    if (!ready) return;
    const section = location.hash && document.getElementById(location.hash.slice(1));
    if (section) section.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [location.pathname, location.hash, location.key, ready]);

  useEffect(() => {
    document.title = `${translate(titles[location.pathname] ?? 'Massage & wellbeing')} — LaMano.dk`;
  }, [location.pathname, language]);

  async function changeLanguage(next: Language) {
    if (next === language) return;
    setSwitching(true);
    clearMessages();
    try {
      await api('/language', { language: next });
      setLanguage(next);
      setLanguageState(next);
      await reloadCatalog();
    } catch (reason) {
      fail(reason);
    } finally {
      setSwitching(false);
    }
  }

  async function logOut() {
    try {
      await api('/auth/logout', {});
      setUser(null);
      go('/');
    } catch (reason) {
      fail(reason);
    }
  }

  const app = useMemo<AppState | null>(
    () =>
      catalog && { t: translate, language, user, setUser, catalog, reloadCatalog, notify, fail, clearMessages, go },
    [language, user, catalog, reloadCatalog, notify, fail, clearMessages, go],
  );

  if (!app) {
    return (
      <div className="wrap">
        <section className="auth panel" role="status">
          {startError ? (
            <>
              <h2>{t('Unable to connect', 'Forbindelsen kunne ikke oprettes')}</h2>
              <p>{t('Please try again in a moment.', 'Prøv igen om et øjeblik.')}</p>
              <button className="btn" onClick={() => void start()}>
                {t('Try again', 'Prøv igen')}
              </button>
            </>
          ) : (
            t('Loading…', 'Indlæser…')
          )}
        </section>
      </div>
    );
  }

  const logo = (
    <Link className="logo" to="/">
      LaMano.dk<span>{t('Massage & wellbeing')}</span>
    </Link>
  );

  return (
    <AppContext value={app}>
      <div className="wrap">
        <header>
          {logo}
          <nav aria-label={t('Main navigation')}>
            <Link to="/#treatments">{t('Treatments')}</Link>
            <Link to="/#experience">{t('The experience')}</Link>
            <Link to="/about">{t('About me')}</Link>
            <Link to="/my-bookings">{t('My bookings')}</Link>
            {user?.is_staff && <Link to="/admin">Admin</Link>}
          </nav>
          <div className="nav-actions">
            {user ? (
              <button className="text-btn" onClick={() => void logOut()}>
                {t('Log out')}
              </button>
            ) : (
              <Link to="/login">{t('Log in ↗')}</Link>
            )}
            <BookButton />
          </div>
        </header>
        <div className="language-bar">
          <div className="language-switch">
            <span>{t('Language')}</span>
            {(['da', 'en'] as const).map((code) => (
              <button
                key={code}
                className={code === language ? 'active' : ''}
                aria-pressed={code === language}
                disabled={switching}
                onClick={() => void changeLanguage(code)}
              >
                {code === 'da' ? 'Dansk' : 'English'}
              </button>
            ))}
          </div>
        </div>
        <div id="messages" aria-live="polite" ref={messages}>
          {notice && <p className="notice">{notice}</p>}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
        <main id="main">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/about" element={<About />} />
            <Route path="/book" element={<Book />} />
            <Route path="/my-bookings" element={<MyBookings />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/login" element={<Auth key="login" kind="login" />} />
            <Route path="/signup" element={<Auth key="register" kind="register" />} />
            <Route path="/forgot" element={<Auth key="forgot" kind="forgot" />} />
            <Route path="/reset" element={<Auth key="reset" kind="reset" />} />
            <Route
              path="*"
              element={
                <section className="auth panel">
                  <h2>404</h2>
                  <Link to="/">{t('Back to home', 'Til forsiden')}</Link>
                </section>
              }
            />
          </Routes>
        </main>
        <footer>
          {logo}
          <div>
            <p>{t('Space to feel good')}</p>
            <Link to="/my-bookings">{t('Manage your bookings ↗')}</Link>
          </div>
        </footer>
      </div>
    </AppContext>
  );
}
