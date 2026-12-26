<?php
declare(strict_types=1);

require __DIR__ . '/lib/core.php';
require __DIR__ . '/lib/mail.php';

$check = function (string $name, callable $work) use (&$results): void {
    try {
        $results[] = ['name' => $name, 'ok' => true, 'text' => $work()];
    } catch (Throwable $e) {
        $results[] = ['name' => $name, 'ok' => false, 'text' => $e->getMessage()];
    }
};

$check('MySQL', function (): string {
    $table = 'lm_check_' . bin2hex(random_bytes(4));
    db()->exec("CREATE TABLE $table (data JSON NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    db()->exec("DROP TABLE $table");
    $tables = rows("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()");
    $ours = array_filter($tables, fn(array $t) => str_starts_with($t['name'], 'lm_'));
    if ($ours !== [] && !in_array('lm_migrations', array_column($ours, 'name'), true)) {
        throw new RuntimeException('This database already has lm_ tables from something else. Use another database.');
    }
    $others = count($tables) - count($ours);
    return db()->getAttribute(PDO::ATTR_SERVER_VERSION) . ($others ? ", shared with $others other tables that will not be touched" : '');
});

$check('Mail', function (): string {
    [$socket] = smtp_login();
    fwrite($socket, "QUIT\r\n");
    fclose($socket);
    return 'login works (no mail was sent)';
});
