import { createContext, useContext } from 'react';
import type { translate } from './i18n';
import type { Catalog, Language, User } from './types';

export interface AppState {
  t: typeof translate;
  language: Language;
  user: User | null;
  setUser: (user: User | null) => void;
  catalog: Catalog;
  reloadCatalog: () => Promise<void>;
  /** Shows a message above the page. It stays through one navigation made with `go`. */
  notify: (message: string) => void;
  fail: (error: unknown) => void;
  clearMessages: () => void;
  go: (to: string, message?: string) => void;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const app = useContext(AppContext);
  if (!app) throw new Error('useApp must be used inside <App>');
  return app;
}
