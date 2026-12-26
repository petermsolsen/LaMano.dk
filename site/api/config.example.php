<?php
// For local development: copy to config.php. ./site/deploy writes the server's copy itself.
return [
    'site_url' => 'http://localhost:5173',
    'build' => 'dev',
    'db' => ['host' => '127.0.0.1', 'port' => 3306, 'name' => 'lamano', 'user' => 'lamano', 'password' => 'lamano'],
    // Empty host: mails stay in lm_outbox, where you can read them.
    'smtp' => ['host' => '', 'port' => 587, 'user' => '', 'password' => ''],
    'mail_from' => 'booking@lamano.dk',
    'notify_email' => '',
    'cancellation_hours' => 24,
    'horizon_days' => 60,
    'deploy_token_hash' => '',
];
