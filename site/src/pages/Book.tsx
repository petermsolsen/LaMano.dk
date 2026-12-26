import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ApiError, api } from '../api';
import { useApp } from '../app-context';
import { Rich } from '../components';
import { copenhagenDay } from '../i18n';
import type { Slot } from '../types';

export function Book() {
  const { t, catalog, user } = useApp();
  return (
    <section className="booking-layout">
      <div>
        <div className="eyebrow">{t('Make space for yourself')}</div>
        <h1 className="page-title">
          <Rich text={t('Your next<br><em>quiet moment.</em>')} />
        </h1>
        <p>{t('Choose a treatment and a time that feels right.')}</p>
        <div className="notice">
          {t('All appointments use Copenhagen time.')}
          <br />
          {t('Free online cancellation until %(hours)s hours before your appointment.').replace(
            '%(hours)s',
            String(catalog.cancellation_hours),
          )}
          <br />
          {t('Payment at the studio.')}
        </div>
      </div>
      <div className="panel">
        {!user ? (
          <>
            <h2>{t('Your quiet corner')}</h2>
            <p>{t('Log in to book and manage your appointments.')}</p>
            <Link className="btn" to="/login">
              {t('Log in →')}
            </Link>
            <p>
              <Link className="underlined" to="/signup">
                {t('Create an account')}
              </Link>
            </p>
          </>
        ) : catalog.treatments.length && catalog.therapists.length ? (
          <BookingForm />
        ) : (
          <p>{t('Treatments will be available soon.')}</p>
        )}
      </div>
    </section>
  );
}

function BookingForm() {
  const { t, catalog, go, fail, clearMessages } = useApp();
  const [params] = useSearchParams();
  const [treatment, setTreatment] = useState(() => {
    const asked = Number(params.get('treatment'));
    return (catalog.treatments.find((x) => x.id === asked) ?? catalog.treatments[0]!).id;
  });
  const [therapist, setTherapist] = useState(catalog.therapists[0]!.id);
  const [day, setDay] = useState(() => copenhagenDay());
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [slotError, setSlotError] = useState('');
  const [selected, setSelected] = useState('');
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  // The same key is sent again if a booking is retried, so a lost answer never books twice.
  const requestKey = useRef('');

  useEffect(() => {
    let current = true;
    setSlots(null);
    setSlotError('');
    setSelected('');
    if (!day) {
      setSlots([]);
      return;
    }
    api<{ slots: Slot[] }>(`/availability?treatment=${treatment}&therapist=${therapist}&date=${encodeURIComponent(day)}`).then(
      (answer) => current && setSlots(answer.slots),
      (error) => current && setSlotError(error instanceof Error ? error.message : t('Could not load availability.')),
    );
    return () => {
      current = false;
    };
  }, [treatment, therapist, day, round, t]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    clearMessages();
    try {
      await api('/bookings', { treatment, therapist, starts_at: selected, request_key: requestKey.current });
      go('/my-bookings', t('Your booking is confirmed.'));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'unavailable') setRound((n) => n + 1);
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <label htmlFor="treatment">{t('Your treatment')}</label>
      <select id="treatment" value={treatment} onChange={(e) => setTreatment(Number(e.target.value))}>
        {catalog.treatments.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name} · {x.duration_minutes} min · {x.price_dkk} kr
          </option>
        ))}
      </select>

      <label htmlFor="therapist">{t('Your therapist')}</label>
      <select id="therapist" value={therapist} onChange={(e) => setTherapist(Number(e.target.value))}>
        {catalog.therapists.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>

      <label htmlFor="day">{t('Your preferred day')}</label>
      <input
        id="day"
        type="date"
        required
        value={day}
        min={copenhagenDay()}
        max={copenhagenDay(catalog.horizon_days)}
        onChange={(e) => setDay(e.target.value)}
      />

      <fieldset>
        <legend>{t('Available times')}</legend>
        {slotError ? (
          <>
            <p className="error" role="alert">
              {slotError}
            </p>
            <button type="button" onClick={() => setRound((n) => n + 1)}>
              {t('Try again', 'Prøv igen')}
            </button>
          </>
        ) : slots === null ? (
          <p role="status">{t('Loading available times…')}</p>
        ) : slots.length === 0 ? (
          <p>{t('No times available on this day. Try another date.')}</p>
        ) : (
          <div className="times">
            {slots.map((slot) => (
              <button
                key={slot.starts_at}
                type="button"
                className={selected === slot.starts_at ? 'time selected' : 'time'}
                aria-pressed={selected === slot.starts_at}
                onClick={() => {
                  setSelected(slot.starts_at);
                  requestKey.current = crypto.randomUUID();
                }}
              >
                {slot.label}
              </button>
            ))}
          </div>
        )}
      </fieldset>

      <button className="btn full" type="submit" disabled={!selected || busy}>
        {busy ? t('Reserving your time…') : t('Confirm booking →')}
      </button>
      <p className="tiny">
        {t('Your confirmation will appear in My bookings. We’ll also send a confirmation email.')}
      </p>
    </form>
  );
}
