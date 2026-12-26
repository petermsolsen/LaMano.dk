import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, chmodSync, copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseArgs, parseEnv } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { Client } from 'basic-ftp';

const HELP = `Usage: ./site/deploy [command] [options]

  ./site/deploy setup           ask for the Simply.com logins, save them and test them
  ./site/deploy check           test the logins, PHP, MySQL and mail on the server, change nothing
  ./site/deploy                 build, back up the database, upload changed files, update the database, check the site
  ./site/deploy --dry-run       show what would happen, change nothing
  ./site/deploy --files-only    leave the database alone
  ./site/deploy --db-only       only run new database migrations
  ./site/deploy --yes           do not ask before taking over a folder that already has files
  ./site/deploy backup          only download a database backup
  ./site/deploy admin EMAIL     create an admin login, or give it a new password

Settings are in .env.deploy. Backups are saved in ~/LaMano-backups.`;

const ENV_FILE = '.env.deploy';
const STAGE = '.deploy';
const MANIFEST = 'api/.deploy-manifest.json';
const CONFIG = 'api/config.php';
const BACKUPS = path.join(homedir(), 'LaMano-backups');
const KEEP_BACKUPS = 30;

type Manifest = Record<string, string>;
interface Status {
  build: string;
  applied: string[];
  pending: string[];
  php: string;
  mysql: string;
}

class DeployError extends Error {}
/** The server gave a final answer; asking again will not help. */
class FinalError extends DeployError {}

const say = (text: string) => console.log(text);
const step = (text: string) => console.log(`\n▸ ${text}`);
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

// ---------- Settings ----------

/** The folder with one slash in front, or '' if it is not a folder below the top. */
function websiteFolder(value: string): string {
  const dir = `/${value.replace(/^\/+|\/+$/g, '')}`;
  return dir === '/' || dir.split('/').includes('..') ? '' : dir;
}

function readSettings() {
  if (!existsSync(ENV_FILE)) throw new DeployError('Run ./site/deploy setup first. It asks for the Simply.com logins.');
  let env = parseEnv(readFileSync(ENV_FILE, 'utf8'));
  if (!env.DEPLOY_TOKEN) {
    appendFileSync(ENV_FILE, `\n# Made by ./site/deploy. Lets this computer update the database.\nDEPLOY_TOKEN=${randomBytes(32).toString('hex')}\n`);
    env = parseEnv(readFileSync(ENV_FILE, 'utf8'));
  }
  const missing = ['SITE_URL', 'FTP_HOST', 'FTP_USER', 'FTP_PASSWORD', 'FTP_DIR', 'DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD'].filter((key) => !env[key]);
  if (missing.length) throw new DeployError(`Missing in .env.deploy: ${missing.join(', ')}`);

  const get = (key: string, fallback = '') => env[key] || fallback;
  const number = (key: string, fallback: number) => {
    const value = Number(get(key, String(fallback)));
    if (!Number.isInteger(value) || value < 0) throw new DeployError(`${key} must be a whole number.`);
    return value;
  };
  const url = new URL(get('SITE_URL'));
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') {
    throw new DeployError('SITE_URL must start with https://, because passwords and customer data are sent to it.');
  }
  const dir = websiteFolder(get('FTP_DIR'));
  if (!dir) throw new DeployError('FTP_DIR must be the folder of the website, such as /public_html/lamano.');
  return {
    siteUrl: url.origin,
    token: get('DEPLOY_TOKEN'),
    ftp: { host: get('FTP_HOST'), port: number('FTP_PORT', 21), user: get('FTP_USER'), password: get('FTP_PASSWORD'), dir },
    db: { host: get('DB_HOST'), port: number('DB_PORT', 3306), name: get('DB_NAME'), user: get('DB_USER'), password: get('DB_PASSWORD') },
    smtp: { host: get('SMTP_HOST'), port: number('SMTP_PORT', 587), user: get('SMTP_USER'), password: get('SMTP_PASSWORD') },
    mailFrom: get('MAIL_FROM', get('SMTP_USER')),
    notifyEmail: get('NOTIFY_EMAIL'),
    cancellationHours: number('CANCELLATION_HOURS', 24),
    horizonDays: number('HORIZON_DAYS', 60),
  };
}
type Settings = ReturnType<typeof readSettings>;

// ---------- Build ----------

function php(value: unknown): string {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return `'${value.replace(/[\\']/g, '\\$&')}'`;
  return `[${Object.entries(value as object).map(([key, item]) => `${php(key)} => ${php(item)}`).join(', ')}]`;
}

function filesIn(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== '.DS_Store')
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort();
}

function configCode(s: Settings) {
  const config = {
    site_url: s.siteUrl,
    db: s.db,
    smtp: s.smtp,
    mail_from: s.mailFrom,
    notify_email: s.notifyEmail,
    cancellation_hours: s.cancellationHours,
    horizon_days: s.horizonDays,
    deploy_token_hash: sha(s.token),
  };
  const code = (id: string) => `<?php\n// Written by ./site/deploy. Change .env.deploy instead.\nreturn ${php({ build: id, ...config })};\n`;
  return { config, code };
}

/** Puts the finished website in .deploy/ and returns a hash of every file. */
function build(s: Settings): { files: Manifest; id: string } {
  execFileSync('npm', ['run', '--silent', 'build'], { stdio: 'inherit' });
  rmSync(STAGE, { recursive: true, force: true });
  const copy = (from: string, to: string) => {
    mkdirSync(path.dirname(path.join(STAGE, to)), { recursive: true });
    copyFileSync(from, path.join(STAGE, to));
  };
  for (const file of filesIn('dist')) copy(`dist/${file}`, file);
  for (const file of filesIn('api')) {
    if (!/^config\b/.test(file)) copy(`api/${file}`, `api/${file}`);
  }
  const files: Manifest = {};
  for (const file of filesIn(STAGE)) files[file] = sha(readFileSync(path.join(STAGE, file)));

  const { config, code: withId } = configCode(s);
  const id = sha(JSON.stringify([files, config])).slice(0, 12);
  const code = withId(id);
  writeFileSync(path.join(STAGE, CONFIG), code, { mode: 0o600 });
  files[CONFIG] = sha(code);
  return { files, id };
}

// ---------- FTP ----------

/** A fresh connection for each phase, because servers drop idle ones. */
async function withFtp<T>(s: Settings, work: (ftp: Client) => Promise<T>): Promise<T> {
  const ftp = new Client(30_000);
  try {
    await ftp.access({ host: s.ftp.host, port: s.ftp.port, user: s.ftp.user, password: s.ftp.password, secure: true });
    return await work(ftp);
  } catch (error) {
    if (error instanceof DeployError) throw error;
    throw new DeployError(`FTP: ${error instanceof Error ? error.message : error}`);
  } finally {
    ftp.close();
  }
}

async function readRemote(s: Settings): Promise<{ manifest: Manifest | null; hasFiles: boolean }> {
  return withFtp(s, async (ftp) => {
    const parent = path.posix.dirname(s.ftp.dir);
    const found = (await ftp.list(parent)).some((entry) => entry.name === path.posix.basename(s.ftp.dir));
    if (!found) return { manifest: null, hasFiles: false };
    const top = (await ftp.list(s.ftp.dir)).filter((entry) => !['.', '..'].includes(entry.name));
    const api = top.some((entry) => entry.name === 'api') ? await ftp.list(`${s.ftp.dir}/api`) : [];
    if (!api.some((entry) => entry.name === path.posix.basename(MANIFEST))) return { manifest: null, hasFiles: top.length > 0 };
    const chunks: Buffer[] = [];
    const sink = new Writable({
      write(chunk, _encoding, done) {
        chunks.push(chunk);
        done();
      },
    });
    await ftp.downloadTo(sink, `${s.ftp.dir}/${MANIFEST}`);
    return { manifest: JSON.parse(Buffer.concat(chunks).toString()) as Manifest, hasFiles: true };
  });
}

async function upload(s: Settings, files: string[]) {
  if (!files.length) return;
  await withFtp(s, async (ftp) => {
    let folder = '';
    for (const file of files) {
      const target = path.posix.join(s.ftp.dir, path.posix.dirname(file));
      if (target !== folder) await ftp.ensureDir(target);
      folder = target;
      say(`  ↑ ${file}`);
      await ftp.uploadFrom(path.join(STAGE, file), path.posix.basename(file));
    }
  });
}

/** The first time, everything already in the folder is copied to this computer before it is touched. */
async function takeOver(s: Settings, yes: boolean) {
  const target = path.join(BACKUPS, `old-site-${stamp()}`);
  step(`${s.ftp.dir} already has a website that ./site/deploy did not put there`);
  mkdirSync(target, { recursive: true, mode: 0o700 });
  await withFtp(s, (ftp) => ftp.downloadToDir(target, s.ftp.dir));
  say(`  Saved a copy of its ${filesIn(target).length} files in ${target}`);
  say('  If something fails on the way, upload that copy again to get the old site back.');
  say('  Files with the same names will now be replaced. Other files stay. The old database is not changed or copied.');
  if (!yes && (await ask('  Continue? (yes/no) ')).toLowerCase() !== 'yes') throw new DeployError('Stopped. Nothing on the server was changed.');
}

// ---------- The API's /ops addresses ----------

async function ops(s: Settings, action: string, body: object = {}): Promise<Response> {
  const response = await fetch(`${s.siteUrl}/api/ops/${action}`, {
    method: 'POST',
    headers: { 'X-Deploy-Token': s.token, 'X-Language': 'en', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'manual', // never pass the token on to another address
    signal: AbortSignal.timeout(300_000),
  }).catch((error) => {
    throw new DeployError(`${s.siteUrl} did not answer: ${error.cause?.message ?? error.message}`);
  });
  if (response.status >= 300 && response.status < 400) {
    throw new FinalError(`${s.siteUrl} redirects to ${response.headers.get('location')}. Use that address as SITE_URL.`);
  }
  if (!response.ok) {
    const answer = (await response.json().catch(() => ({}))) as { error?: string; code?: string };
    const message = answer.error ? `${s.siteUrl}/api: ${answer.error}` : `${s.siteUrl}/api answered ${response.status}. Does the domain point to ${s.ftp.dir}?`;
    throw answer.code === 'ops' || answer.code === 'php_version' ? new FinalError(message) : new DeployError(message);
  }
  return response;
}

const status = async (s: Settings) => (await (await ops(s, 'status')).json()) as Status;

/** PHP can keep old files in memory for a while, so wait until this build answers. */
async function waitForBuild(s: Settings, id: string): Promise<Status> {
  const deadline = Date.now() + 90_000;
  for (;;) {
    let problem: DeployError;
    try {
      const now = await status(s);
      if (now.build === id) return now;
      problem = new DeployError('The server still runs the previous version. Wait a minute and run ./site/deploy again.');
    } catch (error) {
      if (!(error instanceof DeployError) || error instanceof FinalError) throw error;
      problem = error;
    }
    if (Date.now() > deadline) throw problem;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

async function backup(s: Settings) {
  mkdirSync(BACKUPS, { recursive: true, mode: 0o700 });
  const file = path.join(BACKUPS, `database-${stamp()}.sql.gz`);
  const response = await ops(s, 'backup');
  await pipeline(Readable.fromWeb(response.body as never), createWriteStream(`${file}.part`, { mode: 0o600 }));
  let complete = false;
  try {
    complete = gunzipSync(readFileSync(`${file}.part`)).toString().endsWith('-- LaMano.dk backup complete\n');
  } catch {
    // A cut-off download is not valid gzip.
  }
  if (!complete) throw new DeployError(`The database backup was not complete, so nothing was changed. See ${file}.part`);
  renameSync(`${file}.part`, file);
  say(`  Saved ${file}`);
  const old = readdirSync(BACKUPS).filter((name) => /^database-.*\.sql\.gz$/.test(name)).sort().slice(0, -KEEP_BACKUPS);
  for (const name of old) rmSync(path.join(BACKUPS, name));
}

// ---------- Check ----------

async function visit(s: Settings, address: string, headers: Record<string, string> = {}) {
  const response = await fetch(s.siteUrl + address, { headers, redirect: 'manual', signal: AbortSignal.timeout(90_000) }).catch((error) => {
    const reason = error.cause?.message ?? error.message;
    throw new DeployError(`${s.siteUrl} did not answer: ${reason}\nIs HTTPS turned on for this address in the control panel (Website > HTTPS Protection)?`);
  });
  return { status: response.status, location: response.headers.get('location'), text: await response.text() };
}

/** Finds out which folder the domain really shows, by looking for a plain text file. */
async function findFolder(s: Settings, name: string) {
  let first = await visit(s, `/${name}/probe.txt`);
  for (let i = 0; i < 5 && first.text !== name && !first.location; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    first = await visit(s, `/${name}/probe.txt`);
  }
  if (first.text === name) return;
  if (first.location) {
    throw new DeployError(`${s.siteUrl} redirects to ${first.location.replace(`/${name}/probe.txt`, '')}. Use that address as SITE_URL.`);
  }
  const parts = s.ftp.dir.split('/').filter(Boolean);
  for (let i = parts.length - 1; i > 0; i--) {
    if ((await visit(s, `/${parts.slice(i).join('/')}/${name}/probe.txt`)).text === name) {
      throw new DeployError(`${s.siteUrl} shows /${parts.slice(0, i).join('/')}, not ${s.ftp.dir}.\nIn the control panel, connect the domain to the folder ${s.ftp.dir}.`);
    }
  }
  throw new DeployError(`${s.siteUrl} answered ${first.status} for a test file in ${s.ftp.dir}.\nThe domain shows a folder outside it, or a change in the control panel is not active yet.`);
}

/**
 * Tests everything from the server itself, without touching the site: a small PHP file goes
 * into a new folder with a random name, answers once, and is deleted again.
 */
async function check(s: Settings) {
  step(`Testing ${s.siteUrl}`);
  const name = `lamano-check-${randomBytes(8).toString('hex')}`;
  const remote = `${s.ftp.dir}/${name}`;
  const files: [string, string | Buffer][] = [
    ['.htaccess', 'RewriteEngine Off\n'],
    ['probe.txt', name],
    ['config.php', configCode(s).code('check')],
    ['lib/core.php', readFileSync('api/lib/core.php')],
    ['lib/mail.php', readFileSync('api/lib/mail.php')],
    ['checks.php', readFileSync('scripts/server-checks.php')],
    ['index.php', readFileSync('scripts/server-check.php')],
  ];
  let results: { name: string; ok: boolean; text: string }[] | undefined;
  try {
    await withFtp(s, async (ftp) => {
      for (const [file, content] of files) {
        await ftp.ensureDir(path.posix.join(remote, path.posix.dirname(file)));
        await ftp.uploadFrom(Readable.from([content]), path.posix.basename(file));
      }
    });
    say(`  ✓ FTP: files can be saved in ${s.ftp.dir}`);
    await findFolder(s, name);
    say(`  ✓ HTTPS: ${s.siteUrl} shows ${s.ftp.dir}`);
    const { status, text } = await visit(s, `/${name}/index.php`, { 'X-Deploy-Token': s.token });
    try {
      results = JSON.parse(text).results;
    } catch {
      // Handled below: the server sent something else than our JSON.
    }
    if (!results) {
      const shown = text.replace(/<(style|script)[^]*?<\/\1>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
      throw new DeployError(`Files in the folder are shown, but PHP did not run. ${s.siteUrl} answered ${status}: ${shown || '(empty)'}`);
    }
  } finally {
    // The test folder holds the settings, so it must never be left behind quietly.
    await withFtp(s, async (ftp) => {
      if ((await ftp.list(s.ftp.dir)).some((entry) => entry.name === name)) await ftp.removeDir(remote);
    }).catch(() => say(`  ! Delete this folder on the server yourself: ${remote}`));
  }
  for (const result of results) say(`  ${result.ok ? '✓' : '✗'} ${result.name}: ${result.text}`);
  if (results.some((result) => !result.ok)) {
    throw new DeployError('Fix the lines marked ✗ and run ./site/deploy check again. The website was not changed.');
  }
}

// ---------- Setup ----------

/** Quotes a value so that parseEnv reads back exactly the same text. */
function envLine(key: string, value: string): string {
  for (const quote of ["'", '`', '"']) {
    const line = `${key}=${quote}${value}${quote}`;
    if (!value.includes(quote) && parseEnv(line)[key] === value) return line;
  }
  throw new DeployError(`${key} has a mix of quote characters that cannot be saved. Choose another password for it.`);
}

async function setup() {
  const old: NodeJS.Dict<string> = existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, 'utf8')) : {};
  say('Have the Simply.com control panel open. SIMPLY-GUIDE.md shows where each value is.');
  say('Press Enter to keep the value in [brackets]. Passwords are not shown.');
  const next: Record<string, string> = {};
  const want = async (key: string, label: string, fallback = '', optional = false) => {
    const current = old[key] || fallback;
    for (;;) {
      const answer = (await ask(`  ${label}${current ? ` [${current}]` : ''}: `)) || current;
      if (answer || optional) return (next[key] = answer);
    }
  };
  const secret = async (key: string, label: string) => {
    for (;;) {
      const answer = (await ask(`  ${label}${old[key] ? ' [keep the saved one]' : ''}: `, true)) || old[key];
      if (answer) return (next[key] = answer);
    }
  };

  step('Website');
  await want('SITE_URL', 'Address', 'https://lamano.dk');
  step('FTP');
  await want('FTP_HOST', 'Server', 'ftp.simply.com');
  await want('FTP_USER', 'Username (usually the domain of the hosting plan)');
  await secret('FTP_PASSWORD', 'Password');
  if (old.FTP_DIR && !websiteFolder(old.FTP_DIR)) delete old.FTP_DIR;
  while (!websiteFolder(await want('FTP_DIR', 'Folder of the website', '/public_html/lamano'))) {
    say('  That is the top of the hosting plan. Give the folder of the website.');
  }
  step('MySQL');
  await want('DB_HOST', 'Server');
  await want('DB_NAME', 'Database');
  await want('DB_USER', 'Username');
  await secret('DB_PASSWORD', 'Password');
  step('Mail (a mailbox at Simply.com that sends the confirmations)');
  await want('SMTP_HOST', 'Server', 'websmtp.simply.com');
  await want('SMTP_USER', 'Mailbox address');
  await secret('SMTP_PASSWORD', 'Password');
  await want('NOTIFY_EMAIL', 'Also mail new bookings to (optional)', '', true);
  step('Booking rules');
  await want('CANCELLATION_HOURS', 'Customers can cancel until this many hours before', '24');
  await want('HORIZON_DAYS', 'Customers can book this many days ahead', '60');

  // Settings that setup does not ask about, such as DEPLOY_TOKEN, are kept.
  const lines = Object.entries({ ...old, ...next }).map(([key, value]) => envLine(key, value ?? ''));
  writeFileSync(ENV_FILE, `# Written by ./site/deploy setup. Holds passwords: never commit or share it.\n${lines.join('\n')}\n`, { mode: 0o600 });
  chmodSync(ENV_FILE, 0o600);
  say('\nSaved in site/.env.deploy');
  await check(readSettings());
  say('\n✓ Everything is ready. Next: ./site/deploy --dry-run, then ./site/deploy');
}

// ---------- Asking ----------

function ask(question: string, hidden = false): Promise<string> {
  return new Promise((resolve, reject) => {
    let mute = false;
    const output = new Writable({
      write(chunk, _encoding, done) {
        if (!mute) process.stdout.write(chunk);
        done();
      },
    });
    const rl = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
    let answered = false;
    rl.question(question, (answer) => {
      answered = true;
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(hidden ? answer : answer.trim());
    });
    rl.on('close', () => {
      if (!answered) reject(new DeployError('Stopped: no answer.'));
    });
    mute = hidden;
  });
}

async function createAdmin(s: Settings, email: string) {
  const name = await ask('Name: ');
  const password = await ask('Password (at least 12 characters, not shown): ', true);
  if (password !== (await ask('Repeat password: ', true))) throw new DeployError('The passwords are not the same.');
  await ops(s, 'admin', { email, name, password });
  say(`${email} can now log in at ${s.siteUrl}/login`);
}

// ---------- Deploy ----------

async function checkSite(s: Settings, id: string) {
  const get = async (address: string) => {
    const response = await fetch(s.siteUrl + address, { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new DeployError(`${s.siteUrl}${address} answered ${response.status}.`);
    return response.text();
  };
  const index = readFileSync(path.join(STAGE, 'index.html'), 'utf8');
  for (const page of ['/', '/book']) {
    if ((await get(page)) !== index) throw new DeployError(`${s.siteUrl}${page} does not show the new front page.`);
  }
  for (const [, asset] of index.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) await get(asset!);
  if (JSON.parse(await get('/api/health')).build !== id) throw new DeployError('The API is not running the new version.');
  await get('/api/catalog');
}

async function deploy(s: Settings, options: { dryRun: boolean; filesOnly: boolean; dbOnly: boolean; yes: boolean }) {
  step('Building');
  const { files, id } = build(s);

  step(`Comparing with ${s.ftp.host}${s.ftp.dir}`);
  const { manifest, hasFiles } = await readRemote(s);
  const old = manifest ?? {};
  const isMigration = (file: string) => file.startsWith('api/migrations/') && file.endsWith('.sql');
  const edited = Object.keys(old).filter((file) => isMigration(file) && files[file] !== old[file]);
  if (edited.length) {
    throw new DeployError(`Already used on the server and must not be edited or removed: ${edited.join(', ')}\nAdd a new numbered file in api/migrations instead.`);
  }
  if (options.dbOnly && !manifest) throw new DeployError('Run a full ./site/deploy once before using --db-only.');

  const changed = Object.keys(files).filter((file) => files[file] !== old[file]);
  const removed = Object.keys(old).filter((file) => !(file in files));
  say(`  ${changed.length} files to upload, ${removed.length} to delete`);

  if (options.dryRun) {
    if (!options.dbOnly) {
      for (const file of changed) say(`  ↑ ${file}`);
      for (const file of removed) say(`  ✕ ${file}`);
    }
    if (!options.filesOnly) {
      const applied = manifest ? (await status(s)).applied : [];
      const pending = Object.keys(files).filter(isMigration).map((file) => path.posix.basename(file)).filter((name) => !applied.includes(name));
      say(`  Database: ${pending.length ? pending.join(', ') : 'up to date'}`);
    }
    if (!manifest && hasFiles) say(`  The folder already has files. They would be copied to ${BACKUPS} first.`);
    say('\nDry run: nothing was changed.');
    return;
  }

  if (options.dbOnly) {
    const migrations = changed.filter(isMigration);
    step('Backing up the database');
    await backup(s);
    step('Updating the database');
    await upload(s, migrations);
    await migrate(s);
    // Remember only what was uploaded, so the next full deploy still sees the rest as changed.
    for (const file of migrations) old[file] = files[file]!;
    await saveManifest(s, old);
    say('\n✓ Database is up to date');
    return;
  }

  // Before the first deploy, find wrong logins while the old site is still untouched.
  if (!manifest) await check(s);
  if (!manifest && hasFiles) await takeOver(s, options.yes);

  // The old front page stays up until the API and database behind the new one are ready.
  const inApi = (file: string) => file.startsWith('api/');
  const first = manifest ? changed.filter((file) => file === CONFIG || isMigration(file)) : changed.filter((file) => inApi(file) || file === '.htaccess');
  step('Uploading what the database update needs');
  await upload(s, first);
  const now = await waitForBuild(s, id);
  say(`  Server runs PHP ${now.php} and MySQL ${now.mysql}`);

  if (options.filesOnly) {
    if (now.pending.length) say(`  ! Skipped, because of --files-only: ${now.pending.join(', ')}`);
  } else {
    if (now.applied.length) {
      step('Backing up the database');
      await backup(s);
    }
    step('Updating the database');
    await migrate(s);
  }

  step('Uploading the website');
  const rest = changed.filter((file) => !first.includes(file) && file !== 'index.html');
  await upload(s, changed.includes('index.html') ? [...rest, 'index.html'] : rest);
  if (removed.length) {
    await withFtp(s, async (ftp) => {
      for (const file of removed) {
        say(`  ✕ ${file}`);
        await ftp.remove(`${s.ftp.dir}/${file}`, true);
      }
    });
  }
  await saveManifest(s, files);

  step('Checking the site');
  await checkSite(s, id);
  say(`\n✓ ${s.siteUrl} is live (build ${id})`);
  if (!manifest) say('Create the first admin login with: ./site/deploy admin EMAIL');
}

async function migrate(s: Settings) {
  const { applied } = (await (await ops(s, 'migrate')).json()) as { applied: string[] };
  for (const name of applied) say(`  ✓ ${name}`);
  if (!applied.length) say('  Already up to date');
}

async function saveManifest(s: Settings, files: Manifest) {
  writeFileSync(path.join(STAGE, MANIFEST), JSON.stringify(files, null, 1));
  await withFtp(s, async (ftp) => {
    await ftp.uploadFrom(path.join(STAGE, MANIFEST), `${s.ftp.dir}/${MANIFEST}`);
  });
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'dry-run': { type: 'boolean', default: false },
      'files-only': { type: 'boolean', default: false },
      'db-only': { type: 'boolean', default: false },
      yes: { type: 'boolean', short: 'y', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) return say(HELP);
  if (values['files-only'] && values['db-only']) throw new DeployError('Choose --files-only or --db-only, not both.');
  const [command, email] = positionals;
  if (command === undefined) {
    return deploy(readSettings(), { dryRun: values['dry-run'], filesOnly: values['files-only'], dbOnly: values['db-only'], yes: values.yes });
  }
  if (command === 'setup') return setup();
  if (command === 'check') {
    await check(readSettings());
    return say('\n✓ Everything is ready');
  }
  if (command === 'backup') return backup(readSettings());
  if (command === 'admin' && email) return createAdmin(readSettings(), email);
  throw new DeployError(HELP);
}

try {
  await main();
} catch (error) {
  console.error(`\n✗ ${error instanceof DeployError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS') ? (error as Error).message : (error as Error).stack}`);
  process.exitCode = 1;
}
