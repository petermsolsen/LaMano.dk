// End-to-end test of the API, against a local or test server only. It creates users and bookings.
//   LAMANO_TEST_URL=http://localhost:5173 ADMIN_EMAIL=… ADMIN_PASSWORD=… npm test
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, test } from 'node:test';

const base = process.env.LAMANO_TEST_URL ?? 'http://localhost:5173';
if (!/^(localhost|127\.0\.0\.1|.+\.test)$/.test(new URL(base).hostname)) throw new Error('Never run this against the real site.');

class Visitor {
  cookies = new Map<string, string>();
  csrf = '';

  async call(path: string, body?: unknown, headers: Record<string, string> = {}) {
    const response = await fetch(`${base}/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        'X-CSRF-Token': this.csrf,
        'X-Language': 'en',
        'Content-Type': 'application/json',
        ...headers,
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/)!;
      this.cookies.set(name!, value!);
    }
    const data = (await response.json()) as any;
    if (data.csrf) this.csrf = data.csrf;
    return { status: response.status, data };
  }

  async ok(path: string, body?: unknown) {
    const { status, data } = await this.call(path, body);
    assert.equal(status, 200, `${path}: ${JSON.stringify(data)}`);
    return data;
  }
}

const run = randomUUID().slice(0, 8);
const password = 'a long test password';
const admin = new Visitor();
const anna = new Visitor();
const bo = new Visitor();
let treatment = 0;
let therapist = 0;

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const slots = async (date: string) =>
  (await anna.ok(`/availability?treatment=${treatment}&therapist=${therapist}&date=${date}`)).slots as { starts_at: string; label: string }[];
const booking = (starts_at: string, request_key: string = randomUUID()) => ({ treatment, therapist, starts_at, request_key });

before(async () => {
  await admin.ok('/session');
  await admin.ok('/auth/login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
  treatment = (
    await admin.ok('/admin/treatment', {
      id: 0, slug: `test-${run}`, names: { da: 'Ro & nærvær', en: 'Calm <b>' }, descriptions: { da: 'Æøå', en: '' },
      duration_minutes: 60, price_dkk: '649.50', active: true,
    })
  ).id;
  therapist = (await admin.ok('/admin/therapist', { id: 0, name: `Test ${run}`, active: true })).id;
  await admin.ok('/admin/hours', { therapist, hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: '09:00', closes: '12:00' })) });
  for (const [visitor, name] of [[anna, 'anna'], [bo, 'bo']] as const) {
    await visitor.ok('/session');
    await visitor.ok('/auth/register', { name, email: `${name}-${run}@example.com`, password });
  }
});

test('a POST without the CSRF token is refused', async () => {
  assert.equal((await anna.call('/language', { language: 'en' }, { 'X-CSRF-Token': 'wrong' })).status, 403);
});

test('an hour fits 5 times between 9 and 12', async () => {
  assert.deepEqual((await slots(day(3))).map((s) => s.label), ['09:00', '09:30', '10:00', '10:30', '11:00']);
  assert.deepEqual(await slots(day(400)), []);
  assert.deepEqual(await slots(day(-1)), []);
});

test('only one of many simultaneous bookings gets the time', async () => {
  const start = (await slots(day(4)))[2]!.starts_at;
  const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? anna : bo).call('/bookings', booking(start))));
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, ...Array(11).fill(409)]);
  assert.deepEqual((await slots(day(4))).map((s) => s.label), ['09:00', '11:00']);
});

test('repeating a request returns the same booking', async () => {
  const [first, , third] = await slots(day(5));
  const request = booking(first!.starts_at);
  const one = await anna.ok('/bookings', request);
  assert.equal((await anna.ok('/bookings', request)).booking.id, one.booking.id);
  assert.equal(one.booking.price_dkk, '649.50');
  assert.equal((await anna.call('/bookings', booking(third!.starts_at, request.request_key))).data.code, 'request_key');
});

test('a time outside the offered ones is refused', async () => {
  const start = (await slots(day(6)))[0]!.starts_at;
  assert.equal((await anna.call('/bookings', booking(start.replace('T09:00', 'T09:10')))).data.code, 'unavailable');
  assert.equal((await anna.call('/bookings', booking(start.replace('T09:00', 'T20:00')))).data.code, 'unavailable');
  assert.equal((await anna.call('/bookings', booking('tomorrow'))).status, 400);
});

test('customers cancel only their own bookings, and the time is free again', async () => {
  const start = (await slots(day(7)))[0]!.starts_at;
  const { id } = (await anna.ok('/bookings', booking(start))).booking;
  assert.equal((await bo.call(`/bookings/${id}/cancel`, {})).status, 404);
  assert.equal((await bo.call(`/admin/bookings/${id}/cancel`, {})).status, 403);
  await anna.ok(`/bookings/${id}/cancel`, {});
  assert.equal((await slots(day(7)))[0]!.starts_at, start);
  assert.equal((await anna.ok('/bookings')).bookings.find((b: any) => b.id === id).status, 'cancelled');
});

test('the cancellation limit holds for customers but not for staff', async () => {
  await admin.ok('/admin/hours', { therapist, hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: '00:00', closes: '23:59' })) });
  const soon = [...(await slots(day(0))), ...(await slots(day(1)))].find((s) => Date.parse(s.starts_at) < Date.now() + 20 * 3_600_000)!;
  const { id, can_cancel } = (await anna.ok('/bookings', booking(soon.starts_at))).booking;
  assert.equal(can_cancel, false);
  assert.equal((await anna.call(`/bookings/${id}/cancel`, {})).data.code, 'too_late');
  await admin.ok(`/admin/bookings/${id}/cancel`, {});
  await admin.ok('/admin/hours', { therapist, hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: '09:00', closes: '12:00' })) });
});

test('time off closes the day, but not over an existing booking', async () => {
  const block = (date: string) => ({ therapist, starts_at: `${date}T08:00`, ends_at: `${date}T18:00` });
  await admin.ok('/admin/block', block(day(8)));
  assert.deepEqual(await slots(day(8)), []);
  assert.equal((await admin.call('/admin/block', block(day(5)))).data.code, 'conflict');
});

test('customers cannot reach the administration', async () => {
  assert.equal((await anna.call('/admin')).status, 403);
  assert.equal((await new Visitor().call('/admin')).status, 401);
  assert.equal((await anna.call('/admin/therapist', { id: 0, name: 'x', active: true })).status, 403);
  assert.equal((await anna.call('/ops/status', {})).status, 404);
});

test('bad admin input is refused', async () => {
  const bad = { id: 0, slug: 'Æ', names: { da: 'x', en: 'x' }, descriptions: {}, duration_minutes: 60, price_dkk: '1', active: true };
  assert.equal((await admin.call('/admin/treatment', bad)).status, 400);
  assert.equal((await admin.call('/admin/treatment', { ...bad, slug: `test-${run}` })).data.code, 'slug');
  assert.equal((await admin.call('/admin/profile', { photo_url: 'javascript:alert(1)' })).status, 400);
  assert.equal((await admin.call('/admin/hours', { therapist, hours: [{ weekday: 1, opens: '12:00', closes: '09:00' }] })).status, 400);
});

test('repeated wrong passwords are slowed down', async () => {
  const guesser = new Visitor();
  await guesser.ok('/session');
  const answers = [];
  for (let i = 0; i < 11; i++) answers.push((await guesser.call('/auth/login', { email: `bo-${run}@example.com`, password: 'wrong' })).status);
  assert.deepEqual(answers, [...Array(10).fill(401), 429]);
});
