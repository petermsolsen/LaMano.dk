<?php
// Entry point for /api. Kept in old syntax so an old PHP version gives a clear message.
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
if (PHP_VERSION_ID < 80100) {
    http_response_code(500);
    echo json_encode(array('error' => 'LaMano.dk needs PHP 8.1 or newer. This server runs ' . PHP_VERSION . '.', 'code' => 'php_version'));
    exit;
}
require __DIR__ . '/lib/app.php';
