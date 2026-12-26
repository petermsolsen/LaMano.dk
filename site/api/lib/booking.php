<?php
declare(strict_types=1);

const SLOT_MINUTES = 30;

function catalog(): array
{
    $l = language();
    return [
        'treatments' => array_map(
            fn(array $t) => ['id' => (int) $t['id'], 'name' => $t["name_$l"], 'description' => $t["description_$l"], 'duration_minutes' => (int) $t['duration_minutes'], 'price_dkk' => money($t['price_dkk'])],
            rows('SELECT * FROM lm_treatments WHERE active = 1 ORDER BY id')
        ),
        'therapists' => rows('SELECT id, name FROM lm_therapists WHERE active = 1 ORDER BY id'),
        'timezone' => ZONE,
        'cancellation_hours' => (int) config('cancellation_hours'),
        'horizon_days' => (int) config('horizon_days'),
    ];
}

/** 650.00 is shown as 650, but 649.50 keeps its øre. */
function money(string $amount): string
{
    return str_ends_with($amount, '.00') ? substr($amount, 0, -3) : $amount;
}

function profile(): array
{
    $p = row('SELECT * FROM lm_profile WHERE id = 1');
    $all = json_decode($p['translations'], true);
    $content = [];
    foreach (PROFILE_FIELDS as $field) {
        $content[$field] = ($all[language()][$field] ?? '') ?: ($all['da'][$field] ?? '');
    }
    return ['display_name' => $p['display_name'], 'photo_url' => $p['photo_url'], 'content' => $content];
}

/** Every free start on a day, in Copenhagen time. */
function free_slots(array $treatment, int $therapist, string $date): array
{
    $zone = new DateTimeZone(ZONE);
    $day = DateTimeImmutable::createFromFormat('!Y-m-d', $date, $zone);
    if ($day === false || $day->format('Y-m-d') !== $date) {
        throw new ApiError('Choose a valid treatment, therapist and date.');
    }
    $now = new DateTimeImmutable('now', $zone);
    if ($day < $now->setTime(0, 0) || $day > $now->modify('+' . (int) config('horizon_days') . ' days')) {
        return [];
    }
    $hours = row('SELECT * FROM lm_hours WHERE therapist_id = ? AND weekday = ?', [$therapist, (int) $day->format('N') - 1]);
    if ($hours === null) {
        return [];
    }
    $closes = $day->modify($hours['closes']);
    $busy = array_map(fn(array $b) => [utc($b['starts_at']), utc($b['ends_at'])], rows(
        "SELECT starts_at, ends_at FROM lm_bookings WHERE therapist_id = ? AND status = 'confirmed' AND starts_at < ? AND ends_at > ?",
        [$therapist, sql_time($closes), sql_time($day)]
    ));
    $slots = [];
    for ($start = $day->modify($hours['opens']); ; $start = $start->modify('+' . SLOT_MINUTES . ' minutes')) {
        $end = $start->modify('+' . (int) $treatment['duration_minutes'] . ' minutes');
        if ($end > $closes) {
            return $slots;
        }
        $taken = $start <= $now;
        foreach ($busy as [$from, $to]) {
            $taken = $taken || ($start < $to && $end > $from);
        }
        if (!$taken) {
            $slots[] = $start;
        }
    }
}

function active_choice(int $treatment, int $therapist): array
{
    $found = row('SELECT * FROM lm_treatments WHERE id = ? AND active = 1', [$treatment]);
    if ($found === null || row('SELECT id FROM lm_therapists WHERE id = ? AND active = 1', [$therapist]) === null) {
        throw new ApiError('Choose a valid treatment, therapist and date.');
    }
    return $found;
}

function availability(): array
{
    $therapist = int_of($_GET, 'therapist');
    $treatment = active_choice(int_of($_GET, 'treatment'), $therapist);
    return ['slots' => array_map(
        fn(DateTimeImmutable $s) => ['starts_at' => $s->format('c'), 'label' => $s->format('H:i')],
        free_slots($treatment, $therapist, text_of($_GET, 'date', 10))
    )];
}

function booking_for_customer(array $b): array
{
    $starts = utc($b['starts_at']);
    return [
        'id' => $b['id'],
        'treatment' => $b['treatment_' . language()],
        'starts_at' => local($b['starts_at'])->format('c'),
        'price_dkk' => money($b['price_dkk']),
        'status' => $b['status'],
        'can_cancel' => $b['status'] === 'confirmed' && $starts >= utc('+' . (int) config('cancellation_hours') . ' hours'),
    ];
}

function my_bookings(): array
{
    return ['bookings' => array_map('booking_for_customer', rows('SELECT * FROM lm_bookings WHERE user_id = ? ORDER BY starts_at DESC', [require_user()['id']]))];
}

function create_booking(): array
{
    $user = require_user();
    limit('booking', (string) $user['id'], 30, 60);
    $therapist = int_of(body(), 'therapist');
    $key = text_of(body(), 'request_key', 64, true);
    $wanted = text_of(body(), 'starts_at', 40, true);
    if (!preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?([+-]\d\d:\d\d|Z)$/', $wanted)) {
        throw new ApiError('Invalid booking details.');
    }
    try {
        $start = (new DateTimeImmutable($wanted))->setTimezone(new DateTimeZone(ZONE));
    } catch (Exception) {
        throw new ApiError('Invalid booking details.');
    }
    $booking = transaction(function () use ($user, $therapist, $key, $start): array {
        // One booking at a time per therapist: this lock is what rules out double bookings.
        row('SELECT id FROM lm_therapists WHERE id = ? FOR UPDATE', [$therapist]);
        $same = row('SELECT * FROM lm_bookings WHERE user_id = ? AND request_key = ?', [$user['id'], $key]);
        if ($same !== null) {
            if ((int) $same['therapist_id'] === $therapist && (int) $same['treatment_id'] === int_of(body(), 'treatment') && utc($same['starts_at']) == $start) {
                return $same;
            }
            throw new ApiError('This request key was already used for a different booking.', 409, 'request_key');
        }
        $treatment = active_choice(int_of(body(), 'treatment'), $therapist);
        if (!in_array($start, free_slots($treatment, $therapist, $start->format('Y-m-d')), false)) {
            throw new ApiError('This time is no longer available. Please select another time.', 409, 'unavailable');
        }
        $id = uuid();
        run(
            'INSERT INTO lm_bookings (id, user_id, therapist_id, treatment_id, treatment_da, treatment_en, price_dkk, starts_at, ends_at, request_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$id, $user['id'], $therapist, $treatment['id'], $treatment['name_da'], $treatment['name_en'], $treatment['price_dkk'], sql_time($start), sql_time($start->modify('+' . (int) $treatment['duration_minutes'] . ' minutes')), $key, sql_time(utc())]
        );
        $booking = row('SELECT * FROM lm_bookings WHERE id = ?', [$id]);
        mail_about_booking($booking, $user, language(), 'confirmed');
        return $booking;
    });
    return ['booking' => booking_for_customer($booking)];
}

function cancel_booking(string $id, bool $asStaff): array
{
    $user = $asStaff ? require_staff() : require_user();
    transaction(function () use ($id, $user, $asStaff): void {
        $booking = row('SELECT * FROM lm_bookings WHERE id = ? FOR UPDATE', [$id]);
        if ($booking === null || (!$asStaff && (int) $booking['user_id'] !== (int) $user['id'])) {
            throw new ApiError('Booking not found.', 404, 'not_found');
        }
        if ($booking['status'] === 'cancelled') {
            return;
        }
        if (!$asStaff && !booking_for_customer($booking)['can_cancel']) {
            throw new ApiError('Online cancellation closes %(hours)s hours before the appointment. Please contact the studio.', 409, 'too_late', ['hours' => config('cancellation_hours')]);
        }
        run("UPDATE lm_bookings SET status = 'cancelled' WHERE id = ?", [$id]);
        if ($booking['user_id'] !== null) {
            $customer = row('SELECT * FROM lm_users WHERE id = ?', [$booking['user_id']]);
            mail_about_booking($booking, $customer, $customer['language'], 'cancelled');
        }
    });
    return ['ok' => true];
}

function mail_about_booking(array $booking, array $customer, string $language, string $event): void
{
    $when = local($booking['starts_at']);
    $line = fn(string $l) => $booking["treatment_$l"] . "\n" . $when->format($l === 'da' ? 'd.m.Y \k\l. H:i' : 'd/m/Y \a\t H:i') . "\n" . money($booking['price_dkk']) . ' kr';
    queue_mail($customer['email'], tr("LaMano.dk — booking $event", [], $language), implode("\n\n", [
        tr("Your booking is $event.", [], $language),
        $line($language),
        tr('Reference:', [], $language) . ' ' . $booking['id'],
        tr('Manage your booking:', [], $language) . "\n" . config('site_url') . '/my-bookings',
    ]));
    if ((string) config('notify_email') !== '') {
        queue_mail((string) config('notify_email'), tr("LaMano.dk — booking $event", [], 'da'), $line('da') . "\n\n{$customer['name']}\n{$customer['email']}");
    }
}
