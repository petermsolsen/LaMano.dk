<?php
// ./site/deploy check puts this in a folder with a random name, calls it once and deletes it again.
// Kept in old syntax at the top, so an old PHP version can still answer.
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
$settings = require __DIR__ . '/config.php';
$token = isset($_SERVER['HTTP_X_DEPLOY_TOKEN']) ? $_SERVER['HTTP_X_DEPLOY_TOKEN'] : '';
if (!hash_equals($settings['deploy_token_hash'], hash('sha256', $token))) {
    http_response_code(404);
    exit;
}
$results = array();
$missing = array_values(array_filter(array('pdo_mysql', 'mbstring', 'openssl', 'zlib', 'session'), function ($name) {
    return !extension_loaded($name);
}));
$phpOk = PHP_VERSION_ID >= 80100;
$results[] = array('name' => 'PHP', 'ok' => $phpOk && !$missing, 'text' => PHP_VERSION . ($phpOk ? '' : ' is too old, 8.1 or newer is needed') . ($missing ? '. Missing: ' . implode(', ', $missing) : ''));
if ($phpOk && !$missing) {
    require __DIR__ . '/checks.php';
}
echo json_encode(array('results' => $results));
