import danish from './da.json';
import type { Language } from './types';

const texts: Record<string, string> = danish;
let language: Language = 'da';

export const getLanguage = () => language;

export function setLanguage(next: Language) {
  language = next;
  document.documentElement.lang = next;
}

/** The first language: the visitor's saved choice, else the browser's. */
export function preferredLanguage(): Language {
  const saved = document.cookie.match(/(?:^|; )lamano_language=(da|en)(?:;|$)/)?.[1];
  return (saved as Language | undefined) ?? (navigator.language.startsWith('en') ? 'en' : 'da');
}

/** English texts are the keys. Danish comes from da.json, or from the second argument. */
export function translate(english: string, da?: string): string {
  return language === 'da' ? (da ?? texts[english] ?? english) : english;
}

const locale = () => (language === 'da' ? 'da-DK' : 'en-GB');

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat(locale(), {
    timeZone: 'Europe/Copenhagen',
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

/** A day in Copenhagen as YYYY-MM-DD, counted from today. */
export function copenhagenDay(daysFromNow = 0): string {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Copenhagen' }).format(new Date());
  const day = new Date(`${today}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + daysFromNow);
  return day.toISOString().slice(0, 10);
}
