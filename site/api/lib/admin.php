<?php
declare(strict_types=1);

const PROFILE_FIELDS = ['title', 'introduction', 'biography', 'approach', 'qualifications'];

function admin_overview(): array
{
    require_staff();
    $p = row('SELECT * FROM lm_profile WHERE id = 1');
    return [
        'email_pending' => (int) run('SELECT COUNT(*) FROM lm_outbox WHERE sent_at IS NULL')->fetchColumn(),
        'profile' => ['display_name' => $p['display_name'], 'photo_url' => $p['photo_url'], 'translations' => json_decode($p['translations'])],
        'treatments' => array_map(fn(array $t) => [
            'id' => (int) $t['id'],
            'slug' => $t['slug'],
            'names' => ['da' => $t['name_da'], 'en' => $t['name_en']],
            'descriptions' => ['da' => $t['description_da'], 'en' => $t['description_en']],
            'duration_minutes' => (int) $t['duration_minutes'],
            'price_dkk' => $t['price_dkk'],
            'active' => (bool) $t['active'],
        ], rows('SELECT * FROM lm_treatments ORDER BY id')),
        'therapists' => array_map(fn(array $t) => ['id' => (int) $t['id'], 'name' => $t['name'], 'active' => (bool) $t['active']], rows('SELECT * FROM lm_therapists ORDER BY id')),
        'hours' => rows("SELECT therapist_id, weekday, TIME_FORMAT(opens, '%H:%i') AS opens, TIME_FORMAT(closes, '%H:%i') AS closes FROM lm_hours"),
        'bookings' => array_map(fn(array $b) => [
            'id' => $b['id'],
            'customer_name' => $b['name'],
            'customer_email' => $b['email'],
            'treatment' => $b['treatment_' . language()],
            'therapist' => $b['therapist'],
            'starts_at' => local($b['starts_at'])->format('c'),
            'ends_at' => local($b['ends_at'])->format('c'),
            'price_dkk' => money($b['price_dkk']),
            'status' => $b['status'],
        ], rows('SELECT b.*, u.name, u.email, t.name AS therapist FROM lm_bookings b LEFT JOIN lm_users u ON u.id = b.user_id JOIN lm_therapists t ON t.id = b.therapist_id ORDER BY b.starts_at DESC LIMIT 250')),
        'customers' => array_map(fn(array $u) => ['name' => $u['name'], 'email' => $u['email'], 'is_staff' => (bool) $u['is_staff']], rows('SELECT * FROM lm_users ORDER BY id DESC LIMIT 250')),
    ];
}

function admin_save_profile(): array
{
    require_staff();
    $photo = text_of(body(), 'photo_url', 500);
    if ($photo !== '' && (!str_starts_with($photo, 'https://') || !filter_var($photo, FILTER_VALIDATE_URL))) {
        throw new ApiError('The photo address must start with https://.');
    }
    $translations = [];
    foreach (['da', 'en'] as $l) {
        $from = body()['translations'][$l] ?? [];
        foreach (PROFILE_FIELDS as $field) {
            $translations[$l][$field] = text_of(is_array($from) ? $from : [], $field, 10_000);
        }
    }
    run('UPDATE lm_profile SET display_name = ?, photo_url = ?, translations = ? WHERE id = 1', [text_of(body(), 'display_name', 150), $photo, json_encode($translations, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)]);
    return ['ok' => true];
}

function admin_save_treatment(): array
{
    require_staff();
    $b = body();
    $names = is_array($b['names'] ?? null) ? $b['names'] : [];
    $descriptions = is_array($b['descriptions'] ?? null) ? $b['descriptions'] : [];
    $slug = text_of($b, 'slug', 80, true);
    $minutes = int_of($b, 'duration_minutes');
    $price = text_of($b, 'price_dkk', 12, true);
    if (!preg_match('/^[a-z0-9-]+$/', $slug) || $minutes < 15 || $minutes > 180 || !preg_match('/^\d{1,6}(\.\d{1,2})?$/', $price)) {
        throw new ApiError('Please check the fields and try again.');
    }
    $values = [$slug, text_of($names, 'da', 120, true), text_of($names, 'en', 120, true), text_of($descriptions, 'da', 5000), text_of($descriptions, 'en', 5000), $minutes, $price, empty($b['active']) ? 0 : 1];
    try {
        return save_row('lm_treatments', ['slug', 'name_da', 'name_en', 'description_da', 'description_en', 'duration_minutes', 'price_dkk', 'active'], $values);
    } catch (PDOException $e) {
        throw is_duplicate($e) ? new ApiError('That short identifier is already in use.', 409, 'slug') : $e;
    }
}

function admin_save_therapist(): array
{
    require_staff();
    return save_row('lm_therapists', ['name', 'active'], [text_of(body(), 'name', 100, true), empty(body()['active']) ? 0 : 1]);
}

/** Updates the row named by the request's id, or adds one when id is 0. */
function save_row(string $table, array $columns, array $values): array
{
    $id = int_of(body(), 'id');
    if ($id === 0) {
        run("INSERT INTO $table (" . implode(', ', $columns) . ') VALUES (' . implode(', ', array_fill(0, count($columns), '?')) . ')', $values);
        return ['id' => (int) db()->lastInsertId()];
    }
    if (row("SELECT id FROM $table WHERE id = ?", [$id]) === null) {
        throw new ApiError('Not found.', 404, 'not_found');
    }
    run("UPDATE $table SET " . implode(' = ?, ', $columns) . ' = ? WHERE id = ?', [...$values, $id]);
    return ['id' => $id];
}

function therapist_of(): int
{
    $id = int_of(body(), 'therapist');
    if (row('SELECT id FROM lm_therapists WHERE id = ? FOR UPDATE', [$id]) === null) {
        throw new ApiError('Not found.', 404, 'not_found');
    }
    return $id;
}

function admin_save_hours(): array
{
    require_staff();
    transaction(function (): void {
        $id = therapist_of();
        run('DELETE FROM lm_hours WHERE therapist_id = ?', [$id]);
        $hours = body()['hours'] ?? [];
        foreach (is_array($hours) ? $hours : [] as $h) {
            $h = is_array($h) ? $h : [];
            $weekday = filter_var($h['weekday'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 0, 'max_range' => 6]]);
            $opens = text_of($h, 'opens', 5, true);
            $closes = text_of($h, 'closes', 5, true);
            if ($weekday === false || !preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $opens) || !preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $closes)) {
                throw new ApiError('Please check the fields and try again.');
            }
            if ($closes <= $opens) {
                throw new ApiError('Closing time must be after opening time.');
            }
            run('INSERT INTO lm_hours (therapist_id, weekday, opens, closes) VALUES (?, ?, ?, ?)', [$id, $weekday, $opens, $closes]);
        }
    });
    return ['ok' => true];
}

function admin_add_block(): array
{
    require_staff();
    $time = function (string $key): DateTimeImmutable {
        $value = text_of(body(), $key, 16, true);
        $parsed = DateTimeImmutable::createFromFormat('!Y-m-d\TH:i', $value, new DateTimeZone(ZONE));
        if ($parsed === false || $parsed->format('Y-m-d\TH:i') !== $value) {
            throw new ApiError('Please check the fields and try again.');
        }
        return $parsed;
    };
    $start = $time('starts_at');
    $end = $time('ends_at');
    if ($end <= $start || $end <= utc()) {
        throw new ApiError('The end must be after the start, and in the future.');
    }
    transaction(function () use ($start, $end): void {
        $id = therapist_of();
        $clash = row(
            "SELECT id FROM lm_bookings WHERE therapist_id = ? AND status = 'confirmed' AND user_id IS NOT NULL AND starts_at < ? AND ends_at > ? LIMIT 1",
            [$id, sql_time($end), sql_time($start)]
        );
        if ($clash !== null) {
            throw new ApiError('There are appointments in this period. Cancel them first.', 409, 'conflict');
        }
        run('INSERT INTO lm_bookings (id, therapist_id, starts_at, ends_at, created_at) VALUES (?, ?, ?, ?, ?)', [uuid(), $id, sql_time($start), sql_time($end), sql_time(utc())]);
    });
    return ['ok' => true];
}
