import { Link } from 'react-router';
import { useApp } from '../app-context';
import { Rich } from '../components';

const motifs = ['❧', '◒', '☼'];

export function Home() {
  const { t, catalog } = useApp();
  return (
    <>
      <section className="hero">
        <div>
          <div className="eyebrow">{t('✧ A little space for yourself')}</div>
          <h1>
            <Rich text={t('Come back<br>to <em>yourself.</em>')} />
          </h1>
          <p>{t('Unhurried massage. Thoughtful care. A quiet moment to leave the everyday behind.')}</p>
          <div className="hero-actions">
            <Link className="btn" to="/book">
              {t('Find your moment ↗')}
            </Link>
            <Link className="underlined" to="/#treatments">
              {t('Explore treatments')}
            </Link>
          </div>
          <p className="tiny">{t('✧ Your pace. Your pressure. Your time.')}</p>
        </div>
        <div className="art">
          <img src="/spa.svg" alt={t('Folded linen, balanced stones and an olive branch in a ceramic vase')} />
          <div className="art-label">
            <span>✳</span>
            <div>
              <strong>{t('Less rush. More you.')}</strong>
              <small>{t('A thoughtful pause, from start to finish.')}</small>
            </div>
          </div>
        </div>
      </section>

      <section className="quick">
        <div>
          <h3>{t('Make time for you.')}</h3>
          <p>{t('Your next moment of calm starts here.')}</p>
        </div>
        <span>{t('Choose your treatment, then find your time.')}</span>
        <Link className="btn" to="/book">
          {t('See available times →')}
        </Link>
      </section>

      <section id="treatments" className="treatments">
        <div className="section-heading">
          <div>
            <div className="eyebrow">{t('The treatment collection')}</div>
            <h2>{t('A little care, your way.')}</h2>
          </div>
          <p>
            {t('Choose the feeling you’re looking for.')}
            <br />
            {t('We’ll make space for the rest.')}
          </p>
        </div>
        <div className="cards">
          {catalog.treatments.map((treatment, i) => (
            <article className="treatment" key={treatment.id}>
              <div className="motif" aria-hidden="true">
                {motifs[i % motifs.length]}
              </div>
              <h3>{treatment.name}</h3>
              <p>{treatment.description}</p>
              <div className="treatment-bottom">
                <span>
                  {treatment.price_dkk} kr
                  <small>
                    {treatment.duration_minutes} {t('minutes · Just for you', 'minutter · Kun til dig')}
                  </small>
                </span>
                <Link
                  className="circle-btn"
                  to={`/book?treatment=${treatment.id}`}
                  aria-label={t('Book %(name)s').replace('%(name)s', treatment.name)}
                >
                  ↗
                </Link>
              </div>
            </article>
          ))}
          {catalog.treatments.length === 0 && <p>{t('Treatments will be available soon.')}</p>}
        </div>
        <p className="tiny">{t('Prices in Danish kroner (DKK). Payment at the studio.')}</p>
      </section>

      <section id="experience" className="experience">
        <div className="experience-art" aria-hidden="true">
          ❧
        </div>
        <div>
          <div className="eyebrow">{t('The LaMano.dk philosophy')}</div>
          <h2>
            <Rich text={t('You don’t need a reason<br>to slow down.')} />
          </h2>
          <p>
            {t(
              'From a warm welcome to a few quiet minutes after your treatment, every detail makes room for you. Share your preferences, settle in, and let the moment be yours.',
            )}
          </p>
          <div className="values">
            <span>{t('Thoughtful touch')}</span>
            <span>{t('Unhurried sessions')}</span>
            <span>{t('Comfort comes first')}</span>
          </div>
        </div>
      </section>
    </>
  );
}
