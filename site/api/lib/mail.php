<?php
declare(strict_types=1);

/** Mails are stored with the change that caused them and sent after the response. */
function queue_mail(string $to, string $subject, string $body): void
{
    $now = sql_time(utc());
    run('INSERT INTO lm_outbox (recipient, subject, body, created_at, next_attempt_at) VALUES (?, ?, ?, ?, ?)', [$to, $subject, $body, $now, $now]);
    $GLOBALS['send_mail_after'] = true;
}

function send_waiting_mail(): void
{
    if ((config('smtp')['host'] ?? '') === '') {
        return;
    }
    $waiting = rows('SELECT * FROM lm_outbox WHERE sent_at IS NULL AND attempts < 10 AND next_attempt_at <= ? ORDER BY id LIMIT 5', [sql_time(utc())]);
    foreach ($waiting as $mail) {
        // Claim it, so two requests at the same moment never send the same mail.
        $wait = 5 * 2 ** min((int) $mail['attempts'], 7);
        $claimed = run(
            'UPDATE lm_outbox SET attempts = attempts + 1, next_attempt_at = ? WHERE id = ? AND attempts = ? AND sent_at IS NULL',
            [sql_time(utc("+$wait minutes")), $mail['id'], $mail['attempts']]
        )->rowCount();
        if ($claimed === 1) {
            smtp_send($mail['recipient'], $mail['subject'], $mail['body']);
            // Drop the text once sent: it can hold a reset link.
            run("UPDATE lm_outbox SET sent_at = ?, body = '' WHERE id = ?", [sql_time(utc()), $mail['id']]);
        }
    }
}

/** Opens an encrypted, logged-in connection. Returns the socket and a function that sends one line. */
function smtp_login(): array
{
    $c = config('smtp');
    $socket = stream_socket_client("tcp://{$c['host']}:{$c['port']}", $number, $error, 15);
    if ($socket === false) {
        throw new RuntimeException("SMTP connection failed: $error");
    }
    stream_set_timeout($socket, 15);
    $say = function (?string $line, int $expect) use ($socket): string {
        if ($line !== null) {
            fwrite($socket, $line . "\r\n");
        }
        $answer = '';
        do {
            $part = fgets($socket, 1000);
            if ($part === false) {
                throw new RuntimeException('SMTP connection was closed');
            }
            $answer .= $part;
        } while (($part[3] ?? ' ') === '-');
        if ((int) substr($answer, 0, 3) !== $expect) {
            // Never log the command: it can be the password.
            throw new RuntimeException('SMTP answered: ' . trim($answer));
        }
        return $answer;
    };
    try {
        $say(null, 220);
        $say('EHLO lamano.dk', 250);
        $say('STARTTLS', 220);
        if (stream_socket_enable_crypto($socket, true, STREAM_CRYPTO_METHOD_TLS_CLIENT) !== true) {
            throw new RuntimeException('SMTP encryption failed');
        }
        $say('EHLO lamano.dk', 250);
        $say('AUTH LOGIN', 334);
        $say(base64_encode($c['user']), 334);
        $say(base64_encode($c['password']), 235);
    } catch (Throwable $e) {
        fclose($socket);
        throw $e;
    }
    return [$socket, $say];
}

function smtp_send(string $to, string $subject, string $body): void
{
    $from = (string) config('mail_from');
    [$socket, $say] = smtp_login();
    try {
        $say("MAIL FROM:<$from>", 250);
        $say("RCPT TO:<$to>", 250);
        $say('DATA', 354);
        $say(implode("\r\n", [
            "From: LaMano.dk <$from>",
            "To: <$to>",
            'Subject: =?UTF-8?B?' . base64_encode($subject) . '?=',
            'Date: ' . gmdate('D, d M Y H:i:s') . ' +0000',
            'Message-ID: <' . uuid() . '@lamano.dk>',
            'MIME-Version: 1.0',
            'Content-Type: text/plain; charset=utf-8',
            'Content-Transfer-Encoding: base64',
            '',
            rtrim(chunk_split(base64_encode($body), 76, "\r\n")),
            '.',
        ]), 250);
        fwrite($socket, "QUIT\r\n");
    } finally {
        fclose($socket);
    }
}
