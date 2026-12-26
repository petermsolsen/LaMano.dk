<?php
declare(strict_types=1);

// Used only by ./deploy: database status, migrations, backup and the first admin login.

function ops_route(string $method, string $path): never
{
    $expected = (string) config('deploy_token_hash');
    $given = hash('sha256', (string) ($_SERVER['HTTP_X_DEPLOY_TOKEN'] ?? ''));
    if ($method !== 'POST' || $expected === '' || !hash_equals($expected, $given)) {
        throw new ApiError('Not found.', 404, 'not_found');
    }
    set_time_limit(300);
    try {
        match ($path) {
            '/ops/status' => respond(ops_status()),
            '/ops/migrate' => respond(ops_migrate()),
            '/ops/backup' => ops_backup(),
            '/ops/admin' => respond(ops_admin()),
            default => throw new ApiError('Not found.', 404, 'not_found'),
        };
    } catch (ApiError $e) {
        throw $e;
    } catch (Throwable $e) {
        // The caller holds the deploy token, so it may see the real reason.
        respond(['error' => $e->getMessage(), 'code' => 'ops'], 500);
    }
}

function lamano_tables(): array
{
    return run("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'lm\\_%' ORDER BY table_name")->fetchAll(PDO::FETCH_COLUMN);
}

function migration_files(): array
{
    $files = [];
    foreach (glob(__DIR__ . '/../migrations/*.sql') ?: [] as $file) {
        $files[basename($file)] = $file;
    }
    ksort($files);
    return $files;
}

function ops_status(): array
{
    $tables = lamano_tables();
    $known = in_array('lm_migrations', $tables, true);
    if ($tables !== [] && !$known) {
        throw new RuntimeException('The database already has lm_ tables that this site did not create. Nothing was changed.');
    }
    $applied = $known ? run('SELECT name FROM lm_migrations ORDER BY name')->fetchAll(PDO::FETCH_COLUMN) : [];
    return ['build' => config('build'), 'applied' => $applied, 'pending' => array_values(array_diff(array_keys(migration_files()), $applied)), 'php' => PHP_VERSION, 'mysql' => db()->getAttribute(PDO::ATTR_SERVER_VERSION)];
}

function ops_migrate(): array
{
    if ((int) run("SELECT GET_LOCK(CONCAT(DATABASE(), '.lamano'), 5)")->fetchColumn() !== 1) {
        throw new RuntimeException('Another deploy is updating the database right now.');
    }
    $pending = ops_status()['pending'];
    db()->exec('CREATE TABLE IF NOT EXISTS lm_migrations (name VARCHAR(190) NOT NULL PRIMARY KEY, applied_at DATETIME NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    foreach ($pending as $name) {
        $sql = (string) preg_replace('/^\s*--.*$/m', '', (string) file_get_contents(migration_files()[$name]));
        $statements = array_values(array_filter(array_map('trim', preg_split('/;\s*(?:\n|$)/', $sql) ?: [])));
        foreach ($statements as $i => $statement) {
            try {
                db()->exec($statement);
            } catch (PDOException $e) {
                // MySQL cannot roll back CREATE/ALTER, so say exactly how far it got.
                throw new RuntimeException("$name stopped at statement " . ($i + 1) . ' of ' . count($statements) . ': ' . $e->getMessage());
            }
        }
        run('INSERT INTO lm_migrations (name, applied_at) VALUES (?, ?)', [$name, sql_time(utc())]);
    }
    return ['applied' => $pending];
}

/** A gzipped SQL file with every lm_ table. Short-lived rows (mails, reset links) are left out. */
function ops_backup(): never
{
    $skipRows = ['lm_outbox', 'lm_password_resets', 'lm_rate_limits'];
    $tables = lamano_tables();
    header('Content-Type: application/gzip');
    $gzip = deflate_init(ZLIB_ENCODING_GZIP);
    $write = function (string $text) use ($gzip): void {
        echo deflate_add($gzip, $text, ZLIB_NO_FLUSH);
    };
    db()->exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    db()->beginTransaction();
    $write("-- LaMano.dk backup " . gmdate('c') . "\nSET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS = 0;\n");
    foreach ($tables as $table) {
        $create = run("SHOW CREATE TABLE `$table`")->fetch(PDO::FETCH_NUM)[1];
        $write("\nDROP TABLE IF EXISTS `$table`;\n$create;\n");
        if (in_array($table, $skipRows, true)) {
            continue;
        }
        foreach (run("SELECT * FROM `$table`") as $r) {
            $columns = implode(', ', array_map(fn($c) => "`$c`", array_keys($r)));
            $write("INSERT INTO `$table` ($columns) VALUES (" . implode(', ', array_map(fn($v) => $v === null ? 'NULL' : db()->quote((string) $v), $r)) . ");\n");
        }
    }
    $write("\nSET FOREIGN_KEY_CHECKS = 1;\n-- LaMano.dk backup complete\n");
    echo deflate_add($gzip, '', ZLIB_FINISH);
    exit;
}

function ops_admin(): array
{
    $email = email_of(body());
    $name = text_of(body(), 'name', 150, true);
    run(
        'INSERT INTO lm_users (name, email, password_hash, is_staff, created_at) VALUES (?, ?, ?, 1, ?)
         ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), is_staff = 1, session_version = session_version + 1',
        [$name, $email, password_hash(password_of(body()), PASSWORD_BCRYPT), sql_time(utc())]
    );
    return ['ok' => true];
}
