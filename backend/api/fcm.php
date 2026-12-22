<?php
declare(strict_types=1);

/**
 * DUITKU - Firebase Cloud Messaging (HTTP v1) Helper tanpa Composer dependency
 *
 * Setup di cPanel (di luar public_html!):
 *   1. Unduh Service Account JSON dari Firebase Console (project: peaceful-velocity-sv0ns).
 *   2. Simpan misalnya di /home/mkversem/private/firebase-sa.json (chmod 600).
 *   3. Set environment variable (SetEnv di .htaccess / config PHP server):
 *        FCM_SERVICE_ACCOUNT_PATH=/home/mkversem/private/firebase-sa.json
 *   4. Pastikan ekstensi PHP openssl & curl aktif.
 */

function fcm_base64url(string $data): string
{
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function fcm_load_service_account(): array
{
    $path = trim((string)(getenv('FCM_SERVICE_ACCOUNT_PATH') ?: ''));
    if ($path === '' || !is_readable($path)) {
        throw new RuntimeException('FCM_SERVICE_ACCOUNT_PATH tidak dikonfigurasi atau file tidak dapat dibaca.');
    }

    $raw = file_get_contents($path);
    $json = is_string($raw) ? json_decode($raw, true) : null;
    if (
        !is_array($json) ||
        empty($json['project_id']) ||
        empty($json['client_email']) ||
        empty($json['private_key'])
    ) {
        throw new RuntimeException('Format JSON Service Account FCM tidak valid.');
    }

    return $json;
}

function fcm_get_access_token(array $serviceAccount): string
{
    $cacheFile = rtrim(sys_get_temp_dir(), DIRECTORY_SEPARATOR) . '/duitku_fcm_oauth_cache.json';
    if (is_readable($cacheFile)) {
        $cached = json_decode((string)file_get_contents($cacheFile), true);
        if (
            is_array($cached) &&
            !empty($cached['access_token']) &&
            ($cached['expires_at'] ?? 0) > (time() + 120) &&
            ($cached['project_id'] ?? '') === $serviceAccount['project_id']
        ) {
            return (string)$cached['access_token'];
        }
    }

    $now = time();
    $header = fcm_base64url((string)json_encode(['alg' => 'RS256', 'typ' => 'JWT']));
    $claims = fcm_base64url((string)json_encode([
        'iss' => $serviceAccount['client_email'],
        'scope' => 'https://www.googleapis.com/auth/firebase.messaging',
        'aud' => $serviceAccount['token_uri'] ?? 'https://oauth2.googleapis.com/token',
        'iat' => $now,
        'exp' => $now + 3600,
    ]));

    $unsignedJwt = $header . '.' . $claims;
    $signature = '';
    if (!openssl_sign($unsignedJwt, $signature, $serviceAccount['private_key'], OPENSSL_ALGO_SHA256)) {
        throw new RuntimeException('Gagal menandatangani JWT FCM dengan OpenSSL.');
    }
    $jwt = $unsignedJwt . '.' . fcm_base64url($signature);

    $tokenUrl = $serviceAccount['token_uri'] ?? 'https://oauth2.googleapis.com/token';
    $ch = curl_init($tokenUrl);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 10,
        CURLOPT_HTTPHEADER => ['Content-Type: application/x-www-form-urlencoded'],
        CURLOPT_POSTFIELDS => http_build_query([
            'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            'assertion' => $jwt,
        ]),
    ]);
    $responseBody = (string)curl_exec($ch);
    $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $curlErr = curl_error($ch);
    curl_close($ch);

    if ($curlErr !== '' || $httpCode < 200 || $httpCode >= 300) {
        throw new RuntimeException("Gagal mengambil OAuth token FCM (HTTP {$httpCode}): {$curlErr}");
    }

    $payload = json_decode($responseBody, true);
    $accessToken = (string)($payload['access_token'] ?? '');
    $expiresIn = (int)($payload['expires_in'] ?? 3600);
    if ($accessToken === '') {
        throw new RuntimeException('Respons OAuth Google tidak menyertakan access_token.');
    }

    @file_put_contents($cacheFile, json_encode([
        'project_id' => $serviceAccount['project_id'],
        'access_token' => $accessToken,
        'expires_at' => $now + $expiresIn,
    ]));

    return $accessToken;
}

function fcm_format_rupiah(float|int|string $amount): string
{
    return 'Rp ' . number_format((float)$amount, 0, ',', '.');
}

/**
 * Mengirim FCM HTTP v1 ke seluruh perangkat terdaftar milik $userId.
 * Token yang sudah UNREGISTERED/NOT_FOUND otomatis dibersihkan dari tabel device_tokens.
 */
function fcm_send_to_user(
    PDO $pdo,
    string $userId,
    string $title,
    string $body,
    array $data = [],
    string $channelId = 'transactions',
    bool $silent = false
): array {
    $stmt = $pdo->prepare(
        'SELECT id, fcm_token, platform FROM device_tokens WHERE user_id = :user_id'
    );
    $stmt->execute([':user_id' => $userId]);
    $devices = $stmt->fetchAll(PDO::FETCH_ASSOC);

    if (empty($devices)) {
        return ['sent' => 0, 'failed' => 0, 'removed' => 0];
    }

    $serviceAccount = fcm_load_service_account();
    $accessToken = fcm_get_access_token($serviceAccount);
    $endpoint = "https://fcm.googleapis.com/v1/projects/{$serviceAccount['project_id']}/messages:send";

    // FCM data payload wajib berupa string key => string value
    $stringData = [
        'channel_id' => $channelId,
        'title' => $title,
        'body' => $body,
        'silent' => $silent ? '1' : '0',
        'ts' => (string)time(),
    ];
    foreach ($data as $key => $value) {
        $stringData[(string)$key] = is_scalar($value) ? (string)$value : (string)json_encode($value);
    }

    $sent = 0;
    $failed = 0;
    $removed = 0;

    foreach ($devices as $device) {
        $message = [
            'token' => $device['fcm_token'],
            'data' => $stringData,
            'android' => [
                'priority' => 'HIGH',
            ],
        ];

        if (!$silent) {
            $message['notification'] = [
                'title' => $title,
                'body' => $body,
            ];
            $message['android']['notification'] = [
                'channel_id' => $channelId,
                'sound' => 'default',
                'default_vibrate_timings' => true,
                'icon' => 'ic_stat_duitku',
                'color' => '#d3f75f',
                'click_action' => 'FCM_PLUGIN_ACTIVITY',
            ];
        }

        $ch = curl_init($endpoint);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $accessToken,
                'Content-Type: application/json',
            ],
            CURLOPT_POSTFIELDS => json_encode(['message' => $message]),
        ]);

        $resBody = (string)curl_exec($ch);
        $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($httpCode >= 200 && $httpCode < 300) {
            $sent++;
            continue;
        }

        $failed++;
        $resJson = json_decode($resBody, true);
        $errorCode = (string)($resJson['error']['details'][0]['errorCode'] ?? $resJson['error']['status'] ?? '');

        if (in_array($errorCode, ['UNREGISTERED', 'NOT_FOUND', 'INVALID_ARGUMENT'], true)) {
            $del = $pdo->prepare('DELETE FROM device_tokens WHERE id = :id');
            $del->execute([':id' => $device['id']]);
            $removed++;
        } else {
            error_log("FCM send failed (HTTP {$httpCode}, {$errorCode}): {$resBody}");
        }
    }

    return ['sent' => $sent, 'failed' => $failed, 'removed' => $removed];
}

function fcm_notify_transaction(PDO $pdo, string $userId, array $tx): array
{
    $type = strtolower((string)($tx['type'] ?? 'out'));
    $amount = fcm_format_rupiah($tx['amount'] ?? 0);
    $txTitle = trim((string)($tx['title'] ?? 'Transaksi'));
    $category = trim((string)($tx['category_name'] ?? 'Umum'));

    if ($type === 'in') {
        $title = "Dana Masuk +{$amount}";
        $body = "{$txTitle} ({$category}) telah dicatat ke saldo DUITKU.";
        $notifType = 'income';
    } else {
        $title = "Transaksi Tercatat -{$amount}";
        $body = "{$txTitle} ({$category}) berhasil disimpan.";
        $notifType = 'transaction';
    }

    return fcm_send_to_user(
        $pdo,
        $userId,
        $title,
        $body,
        [
            'type' => $notifType,
            'route' => 'transaksi',
            'tx_id' => (string)($tx['id'] ?? ''),
        ],
        'transactions',
        false
    );
}

function fcm_notify_debt_reminder(PDO $pdo, string $userId, array $debt, int $daysLeft): array
{
    $label = $daysLeft === 0 ? 'Jatuh tempo hari ini' : "H-{$daysLeft}";
    $kind = ($debt['type'] ?? 'utang') === 'piutang' ? 'Piutang' : 'Utang';
    $person = trim((string)($debt['person'] ?? 'Seseorang'));
    $amount = fcm_format_rupiah($debt['amount'] ?? 0);

    return fcm_send_to_user(
        $pdo,
        $userId,
        "Pengingat {$kind} ({$label})",
        "{$person} · {$amount} jatuh tempo {$debt['due_date']}.",
        [
            'type' => 'debt_reminder',
            'route' => 'utang',
            'debt_id' => (string)($debt['id'] ?? ''),
            'days_left' => (string)$daysLeft,
        ],
        'debts_bills',
        false
    );
}

function fcm_notify_bill_reminder(PDO $pdo, string $userId, array $bill, int $daysLeft): array
{
    $label = $daysLeft === 0 ? 'Jatuh tempo hari ini' : "H-{$daysLeft}";
    $billTitle = trim((string)($bill['title'] ?? 'Tagihan'));
    $amount = fcm_format_rupiah($bill['amount'] ?? 0);

    return fcm_send_to_user(
        $pdo,
        $userId,
        "Tagihan {$label}: {$billTitle}",
        "Nominal {$amount} · jatuh tempo {$bill['due_date']}.",
        [
            'type' => 'bill_reminder',
            'route' => 'dashboard',
            'bill_id' => (string)($bill['id'] ?? ''),
            'days_left' => (string)$daysLeft,
        ],
        'debts_bills',
        false
    );
}

function fcm_notify_sync(PDO $pdo, string $userId, string $entity = 'all'): array
{
    return fcm_send_to_user(
        $pdo,
        $userId,
        '',
        '',
        [
            'type' => 'sync',
            'entity' => $entity,
        ],
        'transactions',
        true
    );
}
