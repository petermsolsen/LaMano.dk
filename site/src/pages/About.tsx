import { Link } from 'react-router';
import { useApp } from '../app-context';
import { BookButton, Loading, useData } from '../components';
import type { Profile } from '../types';

export function About() {
  const { t, user } = useApp();
  const { data: profile } = useData<Profile>('/profile');
  if (!profile) return <Loading />;

  const { content } = profile;
  const extras = [
    { text: content.approach, label: t('My approach'), heading: t('What you can expect.') },
    { text: content.qualifications, label: t('Training & qualifications'), heading: t('My professional background.') },
  ];

  return (
    <>
      <section className="about-hero">
        <div className="portrait">
          <img
            src={profile.photo_url || '/portrait-placeholder.svg'}
            referrerPolicy="no-referrer"
            alt={profile.photo_url ? t('Your massage therapist') : t('Portrait placeholder')}
          />
          <div className="portrait-caption">
            LaMano.dk <span>{t('Massage & wellbeing')}</span>
          </div>
        </div>
        <div className="about-intro">
          <div className="eyebrow">{t('Meet your massage therapist')}</div>
          <h1 className="page-title">{profile.display_name || t('The person behind LaMano.dk')}</h1>
          {content.title && <h2>{content.title}</h2>}
          <p className="prose">{content.introduction || t('A personal introduction is coming soon.')}</p>
          <BookButton>{t('Book a treatment')} ↗</BookButton>
          {user?.is_staff && (
            <p>
              <Link className="underlined" to="/admin">
                {t('Edit your profile in administration')} ↗
              </Link>
            </p>
          )}
        </div>
      </section>
      <section className="about-details">
        <article className="panel">
          <div className="eyebrow">{t('My story')}</div>
          <h2>{t('A little about me.')}</h2>
          <p className="prose">
            {content.biography ||
              t('More about my background and my path into massage will be added here soon.')}
          </p>
        </article>
        {extras.map(
          ({ text, label, heading }) =>
            text && (
              <article className="panel" key={label}>
                <div className="eyebrow">{label}</div>
                <h2>{heading}</h2>
                <p className="prose">{text}</p>
              </article>
            ),
        )}
      </section>
    </>
  );
}
