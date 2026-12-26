import { type FormEvent, type ReactNode, useState } from 'react';
import { api } from '../api';
import { useApp } from '../app-context';
import { Loading, LoginNeeded, useData } from '../components';
import { formatDate } from '../i18n';
import { type AdminData, type AdminTreatment, profileFields } from '../types';

const languages = ['da', 'en'] as const;
const newTreatment: AdminTreatment = {
  id: 0,
  slug: '',
  names: {},
  descriptions: {},
  duration_minutes: 60,
  price_dkk: '',
  active: true,
};

export function Admin() {
  const { user } = useApp();
  const { data, reload } = useData<AdminData>(user?.is_staff ? '/admin' : null);
  if (!user?.is_staff) return <LoginNeeded staff />;
  if (!data) return <Loading />;
  return <AdminPage data={data} reload={reload} />;
}

type Fields = (name: string) => string;

/** A form that saves to /admin/<action> and then shows the saved data. */
function AdminForm(props: {
  action: string;
  className?: string;
  read: (field: Fields, form: FormData) => unknown;
  reload: () => void;
  resetAfter?: boolean;
  children: ReactNode;
}) {
  const { t, notify, fail, reloadCatalog } = useApp();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    try {
      await api(`/admin/${props.action}`, props.read((name) => String(values.get(name) ?? ''), values));
      if (props.resetAfter) form.reset();
      notify(t('Changes saved.', 'Ændringerne er gemt.'));
      props.reload();
      await reloadCatalog();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={props.className} onSubmit={submit}>
      {props.children}
      <button className="btn" type="submit" disabled={busy}>
        {t('Save changes', 'Gem ændringer')}
      </button>
    </form>
  );
}

function AdminPage({ data, reload }: { data: AdminData; reload: () => void }) {
  const { t, notify, fail } = useApp();
  const profileLabels = {
    title: t('Title', 'Titel'),
    introduction: t('Introduction', 'Introduktion'),
    biography: t('Biography', 'Biografi'),
    approach: t('Approach', 'Tilgang'),
    qualifications: t('Qualifications', 'Kvalifikationer'),
  };
  const weekdays = [
    t('Monday', 'Mandag'),
    t('Tuesday', 'Tirsdag'),
    t('Wednesday', 'Onsdag'),
    t('Thursday', 'Torsdag'),
    t('Friday', 'Fredag'),
    t('Saturday', 'Lørdag'),
    t('Sunday', 'Søndag'),
  ];
  const active = t('Active', 'Aktiv');

  async function cancel(id: string) {
    if (!window.confirm(t('Cancel this appointment?'))) return;
    try {
      await api(`/admin/bookings/${id}/cancel`, {});
      notify(t('The booking is cancelled.', 'Bookingen er afbestilt.'));
      reload();
    } catch (error) {
      fail(error);
    }
  }

  return (
    <section className="admin-page">
      <div className="eyebrow">LaMano.dk</div>
      <h1 className="page-title">Administration</h1>
      <p>
        {t('Emails waiting to be sent', 'E-mails, der afventer afsendelse')}: {data.email_pending}
      </p>

      <details className="panel" open>
        <summary>{t('Appointments (latest 250)', 'Aftaler (seneste 250)')}</summary>
        {data.bookings.map((booking) => (
          <article className="appointment" key={booking.id}>
            <div>
              <h3>{booking.customer_name ?? t('Time off', 'Fravær')}</h3>
              {booking.customer_email && <p>{booking.customer_email}</p>}
              {booking.customer_name === null ? (
                <p>
                  {formatDate(booking.starts_at)} – {formatDate(booking.ends_at)}
                </p>
              ) : (
                <>
                  <p>{formatDate(booking.starts_at)}</p>
                  <p>
                    {booking.treatment} · {booking.price_dkk} kr
                  </p>
                </>
              )}
              <p>{booking.therapist}</p>
              <small>{booking.id}</small>
            </div>
            <div>
              <span className="pill">{t(booking.status === 'confirmed' ? 'Confirmed' : 'Cancelled')}</span>
              {booking.status === 'confirmed' && (
                <button className="text-btn cancel" onClick={() => void cancel(booking.id)}>
                  {booking.customer_name === null ? t('Remove', 'Fjern') : t('Cancel booking')}
                </button>
              )}
            </div>
          </article>
        ))}
        {data.bookings.length === 0 && <p>{t('No appointments yet.', 'Ingen aftaler endnu.')}</p>}
      </details>

      <details className="panel">
        <summary>{t('Time off', 'Fravær')}</summary>
        {data.therapists.length === 0 ? (
          <p>{t('Add a therapist first.', 'Opret en massør først.')}</p>
        ) : (
          <AdminForm
            action="block"
            reload={reload}
            resetAfter
            read={(field) => ({
              therapist: Number(field('therapist')),
              starts_at: field('starts_at'),
              ends_at: field('ends_at'),
            })}
          >
            <label>
              {t('Your therapist')}
              <select name="therapist">
                {data.therapists.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="admin-grid">
              <label>
                Start
                <input name="starts_at" type="datetime-local" required />
              </label>
              <label>
                {t('End', 'Slut')}
                <input name="ends_at" type="datetime-local" required />
              </label>
            </div>
            <p className="tiny">{t('Copenhagen time.', 'Dansk tid.')}</p>
          </AdminForm>
        )}
      </details>

      <details className="panel">
        <summary>{t('Treatments and prices', 'Behandlinger og priser')}</summary>
        {[...data.treatments, newTreatment].map((x) => (
          <AdminForm
            key={x.id}
            action="treatment"
            className="admin-item"
            reload={reload}
            resetAfter={x.id === 0}
            read={(field, form) => ({
              id: x.id,
              slug: field('slug'),
              duration_minutes: Number(field('duration_minutes')),
              price_dkk: field('price_dkk'),
              active: form.has('active'),
              names: { da: field('name.da'), en: field('name.en') },
              descriptions: { da: field('description.da'), en: field('description.en') },
            })}
          >
            <h3>{x.id ? x.names.da : t('New treatment', 'Ny behandling')}</h3>
            <label>
              {t('Short identifier (a–z, 0–9 and -)', 'Kort identifikator (a–z, 0–9 og -)')}
              <input name="slug" defaultValue={x.slug} required maxLength={80} pattern="[a-z0-9\-]+" />
            </label>
            <div className="admin-grid">
              {languages.map((l) => (
                <div key={l}>
                  <label>
                    {t('Name', 'Navn')} ({l})
                    <input name={`name.${l}`} defaultValue={x.names[l]} required maxLength={120} />
                  </label>
                  <label>
                    {t('Description', 'Beskrivelse')} ({l})
                    <textarea name={`description.${l}`} rows={4} defaultValue={x.descriptions[l]} />
                  </label>
                </div>
              ))}
            </div>
            <div className="admin-grid">
              <label>
                {t('Minutes', 'Minutter')}
                <input name="duration_minutes" type="number" min={15} max={180} defaultValue={x.duration_minutes} required />
              </label>
              <label>
                DKK
                <input name="price_dkk" type="number" min={0} max={999999.99} step={0.01} defaultValue={x.price_dkk} required />
              </label>
            </div>
            <label className="inline-check">
              <input type="checkbox" name="active" defaultChecked={x.active} />
              {active}
            </label>
          </AdminForm>
        ))}
      </details>

      <details className="panel">
        <summary>{t('Therapists and opening hours', 'Massører og åbningstider')}</summary>
        {[...data.therapists, { id: 0, name: '', active: true }].map((x) => (
          <div className="admin-item" key={x.id}>
            <AdminForm
              action="therapist"
              reload={reload}
              resetAfter={x.id === 0}
              read={(field, form) => ({ id: x.id, name: field('name'), active: form.has('active') })}
            >
              <h3>{x.id ? x.name : t('New therapist', 'Ny massør')}</h3>
              <label>
                {t('Name', 'Navn')}
                <input name="name" defaultValue={x.name} required maxLength={100} />
              </label>
              <label className="inline-check">
                <input type="checkbox" name="active" defaultChecked={x.active} />
                {active}
              </label>
            </AdminForm>
            {x.id > 0 && (
              <AdminForm
                action="hours"
                reload={reload}
                read={(field, form) => ({
                  therapist: x.id,
                  hours: weekdays
                    .map((_, weekday) => ({ weekday, opens: field(`start.${weekday}`), closes: field(`end.${weekday}`) }))
                    .filter(({ weekday }) => form.has(`open.${weekday}`)),
                })}
              >
                <p className="tiny">
                  {t(
                    'Unchecked days are closed. Existing appointments stay booked when hours change.',
                    'Dage uden flueben er lukkede. Eksisterende bookinger bevares, når åbningstider ændres.',
                  )}
                </p>
                {weekdays.map((name, weekday) => {
                  const hours = data.hours.find((h) => h.therapist_id === x.id && h.weekday === weekday);
                  return (
                    <div className="hours-row" key={weekday}>
                      <label className="inline-check">
                        <input type="checkbox" name={`open.${weekday}`} defaultChecked={hours !== undefined} />
                        {name}
                      </label>
                      <input
                        type="time"
                        name={`start.${weekday}`}
                        aria-label={`${name}: ${t('opens', 'åbner')}`}
                        defaultValue={hours?.opens ?? '09:00'}
                      />
                      <input
                        type="time"
                        name={`end.${weekday}`}
                        aria-label={`${name}: ${t('closes', 'lukker')}`}
                        defaultValue={hours?.closes ?? '18:00'}
                      />
                    </div>
                  );
                })}
              </AdminForm>
            )}
          </div>
        ))}
      </details>

      <details className="panel">
        <summary>{t('Your About page', 'Din Om mig-side')}</summary>
        <AdminForm
          action="profile"
          reload={reload}
          read={(field) => ({
            display_name: field('display_name'),
            photo_url: field('photo_url'),
            translations: Object.fromEntries(
              languages.map((l) => [l, Object.fromEntries(profileFields.map((f) => [f, field(`${l}.${f}`)]))]),
            ),
          })}
        >
          <label>
            {t('Public name', 'Offentligt navn')}
            <input name="display_name" defaultValue={data.profile.display_name} maxLength={150} />
          </label>
          <label>
            {t('Portrait URL (HTTPS)', 'Portrætfoto-URL (HTTPS)')}
            <input name="photo_url" type="url" defaultValue={data.profile.photo_url} maxLength={500} />
          </label>
          <div className="admin-grid">
            {languages.map((l) => (
              <div key={l}>
                <h3>{l === 'da' ? 'Dansk' : 'English'}</h3>
                {profileFields.map((f) => (
                  <label key={f}>
                    {profileLabels[f]}
                    <textarea name={`${l}.${f}`} rows={4} defaultValue={data.profile.translations[l]?.[f]} />
                  </label>
                ))}
              </div>
            ))}
          </div>
        </AdminForm>
      </details>

      <details className="panel">
        <summary>{t('Customers (latest 250)', 'Kunder (seneste 250)')}</summary>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{t('Name', 'Navn')}</th>
                <th>{t('Email')}</th>
                <th>{t('Staff', 'Personale')}</th>
              </tr>
            </thead>
            <tbody>
              {data.customers.map((x) => (
                <tr key={x.email}>
                  <td>{x.name}</td>
                  <td>{x.email}</td>
                  <td>{x.is_staff ? '✓' : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
