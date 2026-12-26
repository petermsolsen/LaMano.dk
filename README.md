# LaMano.dk

Website with online booking for La Mano massage: React, TypeScript and Vite in front, a small PHP API and MySQL behind.

## Deploy

```sh
./site/deploy
```

The first run creates `site/.env.deploy`. Fill it in with the FTP, MySQL and mail details from the Simply.com control panel, and run it again. Then create your own login:

```sh
./site/deploy admin you@example.com
```

Log in on the site and add a therapist, opening hours and treatments under **Admin**. Nobody can book before those exist.

| Command | What it does |
| --- | --- |
| `./site/deploy` | Build, back up the database, upload changed files, update the database, check the site |
| `./site/deploy --dry-run` | Show what would happen and change nothing |
| `./site/deploy --files-only` | Leave the database alone |
| `./site/deploy --db-only` | Only run new migrations |
| `./site/deploy backup` | Only download a database backup |
| `./site/deploy admin EMAIL` | Create an admin, or give one a new password |

Needs Node.js 22.12+ on your computer, and PHP 8.1+, MySQL 8 and HTTPS on the server.

**Backups** are saved in `~/LaMano-backups` (the latest 30). They hold customer data, so keep them private. To restore one, unpack it and import it in phpMyAdmin.

**Secrets** live only in `site/.env.deploy`, which git ignores. This repository is public: never commit that file.

## Change the database

Add a new numbered file, such as `site/api/migrations/002_phone.sql`, and deploy. Each file runs once. Never edit one that has been deployed; the script refuses it. Migrations run before the new code is live, so they must also work with the old code. All tables start with `lm_`.

## Work locally

Needs PHP 8.1+ and MySQL on your computer.

```sh
cd site
npm install
cp api/config.example.php api/config.php   # then fill in your local database
for f in api/migrations/*.sql; do mysql -u lamano -p lamano < "$f"; done
npm run dev:api   # in one terminal
npm run dev       # in another
```

`npm test` runs the API tests against a local site; see `site/tests/api.test.ts`.

## Layout

```
site/
  deploy            the deploy command
  scripts/deploy.ts what it does
  src/              React site (Danish texts in da.json)
  public/           images and .htaccess
  api/              PHP API, migrations in api/migrations
```
