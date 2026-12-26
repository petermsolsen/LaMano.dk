-- LaMano.dk: first version of the database.
-- Every table starts with lm_, so the site can share a database with others.
-- All DATETIME values are UTC.

CREATE TABLE lm_users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  language CHAR(2) NOT NULL DEFAULT 'da',
  is_staff TINYINT(1) NOT NULL DEFAULT 0,
  session_version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  UNIQUE KEY lm_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE lm_password_resets (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  expires_at DATETIME NOT NULL,
  CONSTRAINT lm_resets_user FOREIGN KEY (user_id) REFERENCES lm_users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE lm_profile (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  display_name VARCHAR(150) NOT NULL DEFAULT '',
  photo_url VARCHAR(500) NOT NULL DEFAULT '',
  translations JSON NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO lm_profile (id, translations) VALUES (1, '{"da":{},"en":{}}');

CREATE TABLE lm_treatments (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  slug VARCHAR(80) NOT NULL,
  name_da VARCHAR(120) NOT NULL,
  name_en VARCHAR(120) NOT NULL,
  description_da TEXT NOT NULL,
  description_en TEXT NOT NULL,
  duration_minutes SMALLINT UNSIGNED NOT NULL,
  price_dkk DECIMAL(8,2) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY lm_treatments_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE lm_therapists (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- weekday: 0 = Monday. Times are local Copenhagen time.
CREATE TABLE lm_hours (
  therapist_id INT UNSIGNED NOT NULL,
  weekday TINYINT UNSIGNED NOT NULL,
  opens TIME NOT NULL,
  closes TIME NOT NULL,
  PRIMARY KEY (therapist_id, weekday),
  CONSTRAINT lm_hours_therapist FOREIGN KEY (therapist_id) REFERENCES lm_therapists (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A row without a user is time off. Name, price and length are copied from the
-- treatment, so later price changes never alter an existing booking.
CREATE TABLE lm_bookings (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id INT UNSIGNED NULL,
  therapist_id INT UNSIGNED NOT NULL,
  treatment_id INT UNSIGNED NULL,
  treatment_da VARCHAR(120) NOT NULL DEFAULT '',
  treatment_en VARCHAR(120) NOT NULL DEFAULT '',
  price_dkk DECIMAL(8,2) NOT NULL DEFAULT 0,
  starts_at DATETIME NOT NULL,
  ends_at DATETIME NOT NULL,
  status ENUM('confirmed','cancelled') NOT NULL DEFAULT 'confirmed',
  request_key VARCHAR(64) NULL,
  created_at DATETIME NOT NULL,
  UNIQUE KEY lm_bookings_request (user_id, request_key),
  KEY lm_bookings_calendar (therapist_id, status, starts_at),
  CONSTRAINT lm_bookings_user FOREIGN KEY (user_id) REFERENCES lm_users (id),
  CONSTRAINT lm_bookings_therapist FOREIGN KEY (therapist_id) REFERENCES lm_therapists (id),
  CONSTRAINT lm_bookings_treatment FOREIGN KEY (treatment_id) REFERENCES lm_treatments (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE lm_outbox (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  recipient VARCHAR(254) NOT NULL,
  subject VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  created_at DATETIME NOT NULL,
  sent_at DATETIME NULL,
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME NOT NULL,
  KEY lm_outbox_pending (sent_at, next_attempt_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE lm_rate_limits (
  bucket CHAR(64) NOT NULL PRIMARY KEY,
  hits INT UNSIGNED NOT NULL,
  expires_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
