<?php
declare(strict_types=1);

require __DIR__ . '/core.php';
require __DIR__ . '/mail.php';
require __DIR__ . '/auth.php';
require __DIR__ . '/booking.php';
require __DIR__ . '/admin.php';
require __DIR__ . '/ops.php';

set_exception_handler(function (Throwable $e): void {
    if ($e instanceof ApiError) {
        respond(['error' => tr($e->getMessage(), $e->params), 'code' => $e->errorCode], $e->status);
    }
    error_log('LaMano: ' . $e::class . ': ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
    respond(['error' => tr('Something went wrong.'), 'code' => 'server'], 500);
});

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$path = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$path = '/' . trim((string) preg_replace('#^/api(?=/|$)#', '', $path), '/');

if (str_starts_with($path, '/ops/')) {
    ops_route($method, $path);
}
if ($path === '/health') {
    db()->query('SELECT 1 FROM lm_users LIMIT 1');
    respond(['ok' => true, 'build' => config('build')]);
}

start_session();
if ($method === 'POST') {
    require_csrf();
}

$routes = [
    'GET /session' => 'session_state',
    'POST /language' => 'set_language',
    'POST /auth/register' => 'auth_register',
    'POST /auth/login' => 'auth_login',
    'POST /auth/logout' => 'auth_logout',
    'POST /auth/forgot' => 'auth_forgot',
    'POST /auth/reset' => 'auth_reset',
    'GET /catalog' => 'catalog',
    'GET /profile' => 'profile',
    'GET /availability' => 'availability',
    'GET /bookings' => 'my_bookings',
    'POST /bookings' => 'create_booking',
    'GET /admin' => 'admin_overview',
    'POST /admin/profile' => 'admin_save_profile',
    'POST /admin/treatment' => 'admin_save_treatment',
    'POST /admin/therapist' => 'admin_save_therapist',
    'POST /admin/hours' => 'admin_save_hours',
    'POST /admin/block' => 'admin_add_block',
];
$handler = $routes["$method $path"] ?? null;
if ($handler !== null) {
    respond($handler());
}
if ($method === 'POST' && preg_match('#^(/admin)?/bookings/([0-9a-f-]{36})/cancel$#', $path, $m)) {
    respond(cancel_booking($m[2], $m[1] !== ''));
}
throw new ApiError('Not found.', 404, 'not_found');
