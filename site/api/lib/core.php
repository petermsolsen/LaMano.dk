<?php
declare(strict_types=1);

const ZONE = 'Europe/Copenhagen';

final class ApiError extends Exception
{
    public function __construct(string $message, public int $status = 400, public string $errorCode = 'invalid', public array $params = [])
    {
        parent::__construct($message);
    }
}

function config(string $key): mixed
{
    static $config = null;
    if ($config === null) {
        $file = __DIR__ . '/../config.php';
        if (!is_file($file)) {
            throw new RuntimeException('api/config.php is missing');
        }
        $config = require $file;
    }
    return $config[$key] ?? null;
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $c = config('db');
        $pdo = new PDO(
            "mysql:host={$c['host']};port={$c['port']};dbname={$c['name']};charset=utf8mb4",
            $c['user'],
            $c['password'],
            [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_EMULATE_PREPARES => false]
        );
        $pdo->exec("SET time_zone = '+00:00', sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    }
    return $pdo;
}

function run(string $sql, array $params = []): PDOStatement
{
    $statement = db()->prepare($sql);
    $statement->execute($params);
    return $statement;
}

function row(string $sql, array $params = []): ?array
{
    return run($sql, $params)->fetch() ?: null;
}

function rows(string $sql, array $params = []): array
{
    return run($sql, $params)->fetchAll();
}

/** Runs $work in a transaction, and once more if MySQL picked it as a deadlock victim. */
function transaction(callable $work): mixed
{
    for ($attempt = 1; ; $attempt++) {
        db()->beginTransaction();
        try {
            $result = $work();
            db()->commit();
            return $result;
        } catch (Throwable $e) {
            if (db()->inTransaction()) {
                db()->rollBack();
            }
            if ($attempt < 3 && $e instanceof PDOException && in_array($e->errorInfo[1] ?? 0, [1205, 1213], true)) {
                continue;
            }
            throw $e;
        }
    }
}

function is_duplicate(PDOException $e): bool
{
    return ($e->errorInfo[1] ?? 0) === 1062;
}

/** Sends the JSON answer, then uses the time after it to send waiting mails. */
function respond(array $data, int $status = 200): never
{
    $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }
    http_response_code($status);
    if (!function_exists('fastcgi_finish_request')) {
        header('Content-Length: ' . strlen($json));
        header('Connection: close');
    }
    echo $json;
    if ($status < 500 && ($GLOBALS['send_mail_after'] ?? false)) {
        ignore_user_abort(true);
        if (function_exists('fastcgi_finish_request')) {
            fastcgi_finish_request();
        } else {
            while (ob_get_level() > 0) {
                ob_end_flush();
            }
            flush();
        }
        try {
            send_waiting_mail();
        } catch (Throwable $e) {
            error_log('LaMano mail: ' . $e->getMessage());
        }
    }
    exit;
}

function body(): array
{
    static $body = null;
    if ($body === null) {
        $raw = (string) file_get_contents('php://input', false, null, 0, 200_000);
        $body = $raw === '' ? [] : json_decode($raw, true);
        if (!is_array($body)) {
            throw new ApiError('Please check the fields and try again.');
        }
    }
    return $body;
}

/** A trimmed text field from the request, never longer than $max characters. */
function text_of(array $from, string $key, int $max, bool $required = false): string
{
    $value = $from[$key] ?? '';
    if (!is_scalar($value) || !mb_check_encoding((string) $value, 'UTF-8')) {
        throw new ApiError('Please check the fields and try again.');
    }
    $value = trim((string) $value);
    if (mb_strlen($value) > $max || ($required && $value === '')) {
        throw new ApiError('Please check the fields and try again.');
    }
    return $value;
}

function int_of(array $from, string $key): int
{
    return (int) filter_var($from[$key] ?? 0, FILTER_VALIDATE_INT);
}

function utc(string $when = 'now'): DateTimeImmutable
{
    return new DateTimeImmutable($when, new DateTimeZone('UTC'));
}

function sql_time(DateTimeInterface $time): string
{
    return DateTimeImmutable::createFromInterface($time)->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s');
}

function local(string $sqlTime): DateTimeImmutable
{
    return utc($sqlTime)->setTimezone(new DateTimeZone(ZONE));
}

function uuid(): string
{
    $b = random_bytes(16);
    $b[6] = chr(ord($b[6]) & 0x0f | 0x40);
    $b[8] = chr(ord($b[8]) & 0x3f | 0x80);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
}

function language(): string
{
    foreach ([$_SERVER['HTTP_X_LANGUAGE'] ?? '', $_COOKIE['lamano_language'] ?? ''] as $value) {
        if ($value === 'da' || $value === 'en') {
            return $value;
        }
    }
    return 'da';
}

function tr(string $text, array $params = [], ?string $language = null): string
{
    static $danish = [
        'Something went wrong.' => 'Der opstod en fejl.',
        'Not found.' => 'Siden blev ikke fundet.',
        'Please check the fields and try again.' => 'Tjek felterne, og prøv igen.',
        'The request could not be completed. Please reload and try again.' => 'Handlingen kunne ikke gennemføres. Genindlæs siden, og prøv igen.',
        'Too many attempts. Please try again later.' => 'For mange forsøg. Prøv igen senere.',
        'Unable to create this account. Try logging in or resetting your password.' => 'Kontoen kunne ikke oprettes. Prøv at logge ind eller nulstille din adgangskode.',
        'Wrong email or password.' => 'Forkert e-mail eller adgangskode.',
        'Enter a valid email address.' => 'Indtast en gyldig e-mailadresse.',
        'The password must be 12–72 bytes.' => 'Adgangskoden skal fylde 12–72 bytes.',
        'This reset link has expired or has already been used.' => 'Dette link er udløbet eller er allerede blevet brugt.',
        'If an account matches that email, we’ll send a password reset link. It expires in one hour.' => 'Hvis der findes en konto med denne e-mailadresse, sender vi et link til nulstilling af adgangskoden. Linket udløber efter en time.',
        'Password updated.' => 'Adgangskoden er opdateret.',
        'Good to see you, %(name)s.' => 'Godt at se dig, %(name)s.',
        'Please log in.' => 'Log ind.',
        'Staff login required.' => 'Log ind med en personalekonto.',
        'Choose a valid treatment, therapist and date.' => 'Vælg en gyldig behandling, massør og dato.',
        'Invalid booking details.' => 'Ugyldige bookingoplysninger.',
        'Booking not found.' => 'Bookingen blev ikke fundet.',
        'This request key was already used for a different booking.' => 'Denne forespørgsel er allerede brugt til en anden booking.',
        'This time is no longer available. Please select another time.' => 'Denne tid er ikke længere ledig. Vælg en anden tid.',
        'Online cancellation closes %(hours)s hours before the appointment. Please contact the studio.' => 'Du kan afbestille online indtil %(hours)s timer før aftalen. Kontakt venligst klinikken.',
        'That short identifier is already in use.' => 'Den korte identifikator er allerede i brug.',
        'Closing time must be after opening time.' => 'Lukketid skal være efter åbningstid.',
        'The end must be after the start, and in the future.' => 'Slut skal ligge efter start og ude i fremtiden.',
        'There are appointments in this period. Cancel them first.' => 'Der er aftaler i perioden. Afbestil dem først.',
        'The photo address must start with https://.' => 'Billedadressen skal starte med https://.',
        'LaMano.dk — booking confirmed' => 'LaMano.dk — booking bekræftet',
        'LaMano.dk — booking cancelled' => 'LaMano.dk — booking afbestilt',
        'Your booking is confirmed.' => 'Din booking er bekræftet.',
        'Your booking is cancelled.' => 'Din booking er afbestilt.',
        'Manage your booking:' => 'Administrer din booking:',
        'Reference:' => 'Bookingnummer:',
        'Reset your LaMano.dk password' => 'Nulstil din adgangskode til LaMano.dk',
        'You requested a password reset for your LaMano.dk account.' => 'Du har anmodet om at nulstille adgangskoden til din konto hos LaMano.dk.',
        'Open this link within one hour:' => 'Åbn dette link inden for en time:',
        'If you did not request this, you can ignore this email. Your password has not changed.' => 'Hvis du ikke har anmodet om dette, kan du se bort fra denne e-mail. Din adgangskode er ikke ændret.',
    ];
    if (($language ?? language()) === 'da') {
        $text = $danish[$text] ?? $text;
    }
    foreach ($params as $key => $value) {
        $text = str_replace("%($key)s", (string) $value, $text);
    }
    return $text;
}
