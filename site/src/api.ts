import { getLanguage, translate } from './i18n';
import type { Session } from './types';

let csrf = '';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

/** Calls the PHP API: GET without a body, POST with one. */
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const post = body !== undefined;
  const response = await fetch(`/api${path}`, {
    method: post ? 'POST' : 'GET',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'X-Language': getLanguage(),
      ...(post && { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }),
    },
    ...(post && { body: JSON.stringify(body) }),
  });
  const data = await response
    .json()
    .catch(() => ({ error: translate('Unexpected server response.', 'Serveren svarede ikke som forventet.') }));

  if (!response.ok) {
    if (response.status === 401 && data.code === 'login') {
      const session = await api<Session>('/session');
      window.dispatchEvent(new CustomEvent('session-expired', { detail: session }));
    }
    throw new ApiError(data.error ?? 'Server error', response.status, data.code ?? 'server');
  }
  if (data.csrf) csrf = data.csrf;
  return data as T;
}
