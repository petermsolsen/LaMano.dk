# Deploy LaMano.dk to Simply.com, step by step

Steps 1–4 are done once. After that, every update is step 7 alone.

You need a Mac or Linux terminal, git and [Node.js](https://nodejs.org) 22.12 or newer (`node -v` shows yours).

## 1. Get the code

```sh
git clone https://github.com/petermsolsen/LaMano.dk.git
cd LaMano.dk
```

If the pull request is not merged yet, also run `git checkout website`.

## 2. Prepare the hosting plan

Log in at simply.com and open the control panel for the hosting plan that has the La Mano folder.

1. **PHP:** under **Website → PHP Version**, choose 8.1 or newer. The setting covers the whole hosting plan, so first make sure other sites on the same plan can run on it. ([Simply.com's guide](https://www.simply.com/en/support/faq/php/503/), which also covers setting the version for one folder)
2. **HTTPS:** under **Website → HTTPS Protection**, find `lamano.dk` and choose **Let's Encrypt DV certificate**. Do the same for `www.lamano.dk` if you use it. ([guide](https://www.simply.com/en/support/faq/general/557/))
3. **Mailbox:** create one that will send the confirmations, such as `booking@lamano.dk`, in the mail administration. An existing mailbox also works. ([guide](https://www.simply.com/en/support/faq/mail/606/))

Real bookings on the site today? They stay in the old database, but the new site does not show them. Import them, or note them down, before step 6.

## 3. Find the logins

| `setup` asks for | Where it is |
| --- | --- |
| FTP username and password | Control panel, login information, or the welcome email. The username is usually the domain of the hosting plan. |
| FTP folder | The folder `lamano.dk` shows. The suggestion is `/public_html/lamano`. |
| MySQL server, database, username, password | Control panel or the welcome email. You can use the existing database: this site's tables all start with `lm_`. ([guide](https://www.simply.com/en/support/faq/mysql/562/)) |
| Mailbox address and password | The mailbox from step 2 |

The FTP server (`ftp.simply.com`) and mail server (`websmtp.simply.com`) are filled in for you.

## 4. Enter and test them

```sh
./site/deploy setup
```

It saves your answers in `site/.env.deploy`, only on this computer, and then tests them from the server. The website is not changed. You want to see this:

```
  ✓ FTP: files can be saved in /public_html/lamano
  ✓ HTTPS: https://lamano.dk shows /public_html/lamano
  ✓ PHP: …
  ✓ MySQL: …
  ✓ Mail: login works (no mail was sent)
```

A line with ✗ says what is wrong. Run `setup` again to change a login (Enter keeps the others), or `./site/deploy check` to only test again.

## 5. See what will happen

```sh
./site/deploy --dry-run
```

## 6. The first deploy

```sh
./site/deploy
```

1. The script tests the logins once more.
2. It copies the old site to `~/LaMano-backups/old-site-…` on your computer.
3. It asks before it replaces anything. Type `yes`.
4. It creates the database tables, uploads the site and checks that it answers.

Then create your own login, and log in at <https://lamano.dk/login>:

```sh
./site/deploy admin you@example.com
```

Under **Admin**, in this order:

1. **Massører og åbningstider:** add the therapist, save, then set the opening hours.
2. **Behandlinger og priser:** add the treatments.
3. **Din Om mig-side:** name, photo and texts.

Finally, sign up as a customer with another email address, book a time, check that the mail arrives, and cancel it.

## 7. Every update after that

```sh
git pull
./site/deploy
```

The database is backed up to `~/LaMano-backups` first. The backups hold customer data, so keep them private.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| `FTP: 530 …` | Wrong FTP username or password. Run `./site/deploy setup`. |
| `did not answer: …certificate…` | HTTPS is not ready for the address. See step 2. A new certificate can take a little while. |
| `redirects to https://www…` | Run `setup` and enter that address as the website address. |
| `shows /public_html, not /public_html/lamano` | Connect the domain to the `lamano` folder in the control panel. |
| `answered … for a test file` | The domain shows another folder, or a recent change in the control panel is not active yet. |
| `PHP did not run` | The text after it is the server's own message. |
| `✗ PHP: … is too old` | Choose a newer version. See step 2. |
| `✗ MySQL: … Access denied` | Wrong database username or password. |
| `002_….sql stopped at statement …` | The old version is still running. Statements before that one have already run. Undo them in phpMyAdmin (mysql.simply.com) or remove them from the file, then deploy again. |

**Put the old site back:** upload the contents of `~/LaMano-backups/old-site-…` to the same folder with an FTP program, including the hidden `.htaccess`. Its database was never changed.

**Restore the database:** unpack the newest `database-….sql.gz` and import it in phpMyAdmin at mysql.simply.com. It replaces the `lm_` tables only, and bookings made after the backup are lost.
