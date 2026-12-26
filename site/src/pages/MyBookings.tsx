import { useState } from 'react';
import { api } from '../api';
import { useApp } from '../app-context';
import { BookButton, Loading, LoginNeeded, useData } from '../components';
import { formatDate } from '../i18n';
import type { Booking } from '../types';

export function MyBookings() {
  const { t, user, notify, fail } = useApp();
  const { data, reload } = useData<{ bookings: Booking[] }>(user && '/bookings');
  const [busy, setBusy] = useState('');
  if (!user) return <LoginNeeded />;
  if (!data) return <Loading />;

  async function cancel(id: string) {
    if (!window.confirm(t('Cancel this appointment?'))) return;
    setBusy(id);
    try {
      await api(`/bookings/${id}/cancel`, {});
      notify(t('Your booking is cancelled.'));
      reload();
    } catch (error) {
      fail(error);
    } finally {
      setBusy('');
    }
  }

  return (
    <section className="account-page">
      <div className="eyebrow">{t('My bookings')}</div>
      <h1 className="page-title">{t('Your quiet moments')}</h1>
      <p>{t('View and manage your appointments. All times are Copenhagen time.')}</p>
      {data.bookings.map((booking) => (
        <article className="appointment" key={booking.id}>
          <div>
            <h3>{booking.treatment}</h3>
            <p>{formatDate(booking.starts_at)}</p>
            <p>{booking.price_dkk} kr</p>
            <small>
              {t('Reference:')} {booking.id}
            </small>
          </div>
          <div>
            <span className="pill">{t(booking.status === 'confirmed' ? 'Confirmed' : 'Cancelled')}</span>
            {booking.can_cancel && (
              <button className="text-btn cancel" disabled={busy === booking.id} onClick={() => void cancel(booking.id)}>
                {t('Cancel booking')}
              </button>
            )}
          </div>
        </article>
      ))}
      {data.bookings.length === 0 && (
        <div className="panel">
          <h2>{t('A little time, just for you.')}</h2>
          <p>{t('Your first moment of calm is waiting.')}</p>
        </div>
      )}
      <p>
        <BookButton>{t('Book another moment →')}</BookButton>
      </p>
    </section>
  );
}
