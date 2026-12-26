<?php
declare(strict_types=1);

function start_session(): void
{
    $secure = str_starts_with((string) config('site_url'), 'https://');
    ini_set('session.use_strict_mode', '1');
    ini_set('session.gc_maxlifetime', '28800');
    session_name('lamano_session');
    session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'secure' => $secure, 'httponly' => true, 'samesite' => 'Lax']);
    session_start();
    $_SESSION['lamano_csrf'] ??= bin2hex(random_bytes(32));
}

function require_csrf(): void
{
    if (!hash_equals($_SESSION['lamano_csrf'], (string) ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? ''))) {
        throw new ApiError('The request could not be completed. Please reload and try again.', 403, 'csrf');
    }
}

function current_user(): ?array
{
    static $user = false;
    if ($user === false) {
        // A new password raises session_version, which logs out every older session.
        $user = isset($_SESSION['lamano_user'])
            ? row('SELECT * FROM lm_users WHERE id = ? AND session_version = ?', $_SESSION['lamano_user'])
            : null;
    }
    return $user;
}

function require_user(): array
{
    return current_user() ?? throw new ApiError('Please log in.', 401, 'login');
}

function require_staff(): array
{
    $user = require_user();
    if (!$user['is_staff']) {
        throw new ApiError('Staff login required.', 403, 'staff');
    }
    return $user;
}

function public_user(?array $user): ?array
{
    return $user === null ? null : ['name' => $user['name'], 'email' => $user['email'], 'is_staff' => (bool) $user['is_staff']];
}

function sign_in(array $user): array
{
    session_regenerate_id(true);
    $_SESSION['lamano_user'] = [(int) $user['id'], (int) $user['session_version']];
    $_SESSION['lamano_csrf'] = bin2hex(random_bytes(32));
    return [
        'user' => public_user($user),
        'csrf' => $_SESSION['lamano_csrf'],
        'message' => tr('Good to see you, %(name)s.', ['name' => $user['name']]),
    ];
}

function limit(string $what, string $who, int $max, int $minutes): void
{
    $bucket = hash('sha256', "$what|$who");
    $now = sql_time(utc());
    run('DELETE FROM lm_rate_limits WHERE expires_at <= ? LIMIT 200', [$now]);
    run(
        'INSERT INTO lm_rate_limits (bucket, hits, expires_at) VALUES (?, 1, ?) ON DUPLICATE KEY UPDATE hits = hits + 1',
        [$bucket, sql_time(utc("+$minutes minutes"))]
    );
    if ((int) run('SELECT hits FROM lm_rate_limits WHERE bucket = ?', [$bucket])->fetchColumn() > $max) {
        throw new ApiError('Too many attempts. Please try again later.', 429, 'rate_limit');
    }
}

function client_ip(): string
{
    return (string) ($_SERVER['REMOTE_ADDR'] ?? '');
}

function email_of(array $from): string
{
    $email = mb_strtolower(text_of($from, 'email', 254, true));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
        throw new ApiError('Enter a valid email address.');
    }
    return $email;
}

function password_of(array $from): string
{
    $password = $from['password'] ?? '';
    if (!is_string($password) || strlen($password) < 12 || strlen($password) > 72 || str_contains($password, "\0")) {
        throw new ApiError('The password must be 12–72 bytes.');
    }
    return $password;
}

function session_state(): array
{
    // Every visit starts here, so this is also where failed mails get another chance.
    $GLOBALS['send_mail_after'] = true;
    return ['user' => public_user(current_user()), 'language' => language(), 'csrf' => $_SESSION['lamano_csrf']];
}

function set_language(): array
{
    $language = (body()['language'] ?? '') === 'en' ? 'en' : 'da';
    setcookie('lamano_language', $language, ['expires' => time() + 31536000, 'path' => '/', 'samesite' => 'Lax']);
    if ($user = current_user()) {
        run('UPDATE lm_users SET language = ? WHERE id = ?', [$language, $user['id']]);
    }
    return ['language' => $language];
}

function auth_register(): array
{
    limit('register', client_ip(), 10, 60);
    $name = text_of(body(), 'name', 150, true);
    $email = email_of(body());
    $hash = password_hash(password_of(body()), PASSWORD_BCRYPT);
    try {
        run('INSERT INTO lm_users (name, email, password_hash, language, created_at) VALUES (?, ?, ?, ?, ?)', [$name, $email, $hash, language(), sql_time(utc())]);
    } catch (PDOException $e) {
        if (is_duplicate($e)) {
            throw new ApiError('Unable to create this account. Try logging in or resetting your password.', 409, 'account');
        }
        throw $e;
    }
    return sign_in(row('SELECT * FROM lm_users WHERE email = ?', [$email]));
}

function auth_login(): array
{
    $email = email_of(body());
    limit('login-ip', client_ip(), 60, 15);
    limit('login', client_ip() . '|' . $email, 10, 15);
    $user = row('SELECT * FROM lm_users WHERE email = ?', [$email]);
    $password = body()['password'] ?? '';
    // Always check a hash, so the answer takes as long for an unknown email.
    $hash = $user['password_hash'] ?? '$2y$10$usesomesillystringfore7hnbRJHxXVLeakoG8K30oukPsA.ztMG';
    if (!password_verify(is_string($password) ? $password : '', $hash) || $user === null) {
        throw new ApiError('Wrong email or password.', 401, 'credentials');
    }
    run('UPDATE lm_users SET language = ? WHERE id = ?', [language(), $user['id']]);
    return sign_in($user);
}

function auth_logout(): array
{
    $_SESSION = ['lamano_csrf' => bin2hex(random_bytes(32))];
    session_regenerate_id(true);
    return ['user' => null, 'csrf' => $_SESSION['lamano_csrf']];
}

function auth_forgot(): array
{
    $email = email_of(body());
    limit('forgot-ip', client_ip(), 20, 60);
    limit('forgot', $email, 5, 60);
    $user = row('SELECT * FROM lm_users WHERE email = ?', [$email]);
    if ($user !== null) {
        $token = bin2hex(random_bytes(32));
        run('DELETE FROM lm_password_resets WHERE expires_at <= ?', [sql_time(utc())]);
        run('INSERT INTO lm_password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)', [hash('sha256', $token), $user['id'], sql_time(utc('+1 hour'))]);
        queue_mail($user['email'], tr('Reset your LaMano.dk password'), implode("\n\n", [
            tr('You requested a password reset for your LaMano.dk account.'),
            tr('Open this link within one hour:') . "\n" . config('site_url') . '/reset#token=' . $token,
            tr('If you did not request this, you can ignore this email. Your password has not changed.'),
        ]));
    }
    return ['message' => tr('If an account matches that email, we’ll send a password reset link. It expires in one hour.')];
}

function auth_reset(): array
{
    limit('reset', client_ip(), 20, 60);
    $hash = password_hash(password_of(body()), PASSWORD_BCRYPT);
    $token = hash('sha256', text_of(body(), 'token', 200));
    transaction(function () use ($hash, $token): void {
        $reset = row('SELECT * FROM lm_password_resets WHERE token_hash = ? AND expires_at > ? FOR UPDATE', [$token, sql_time(utc())]);
        if ($reset === null) {
            throw new ApiError('This reset link has expired or has already been used.', 400, 'token');
        }
        run('UPDATE lm_users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?', [$hash, $reset['user_id']]);
        run('DELETE FROM lm_password_resets WHERE user_id = ?', [$reset['user_id']]);
    });
    return ['message' => tr('Password updated.')];
}
