<?php
declare(strict_types=1);

/**
 * DUITKU REST API - Device FCM Token Registration
 * Endpoint:
 *   GET    /api/devices.php              -> daftar perangkat aktif milik user
 *   POST   /api/devices.php              -> upsert { fcm_token, platform, device_id }
 *   DELETE /api/devices.php?device_id=.. -> hapus token saat logout
 *
 * Sesuaikan require_once path helper koneksi PDO ($pdo) dan auth Bearer (require_auth_uid)
 * dengan struktur existing di /api/*.php cPanel Anda.
 */

require_once __DIR__ . '/bootstrap.php'; // harus menyediakan $pdo (PDO), require_auth_uid(), json_response(), read_json_body()

$userId = require_auth_uid();
$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');

try {
    if ($method === 'GET') {
        $stmt = $pdo->prepare(
            'SELECT id, user_id, platform, device_id, created_at, updated_at
             FROM device_tokens
             WHERE user_id = :user_id
             ORDER BY updated_at DESC'
        );
        $stmt->execute([':user_id' => $userId]);
        json_response(['ok' => true, 'data' => $stmt->fetchAll(PDO::FETCH_ASSOC)]);
    }

    if ($method === 'POST') {
        $body = read_json_body();
        $fcmToken = trim((string)($body['fcm_token'] ?? ''));
        $deviceId = trim((string)($body['device_id'] ?? ''));
        $platform = strtolower(trim((string)($body['platform'] ?? 'android')));

        if (!in_array($platform, ['android', 'ios', 'web'], true)) {
            $platform = 'android';
        }

        if ($fcmToken === '' || strlen($fcmToken) < 20 || strlen($fcmToken) > 512) {
            json_response(['ok' => false, 'message' => 'fcm_token tidak valid.'], 422);
        }

        if ($deviceId === '' || strlen($deviceId) > 128) {
            json_response(['ok' => false, 'message' => 'device_id tidak valid.'], 422);
        }

        // Hapus token yang sama jika sebelumnya menempel di user/device lain
        $cleanup = $pdo->prepare(
            'DELETE FROM device_tokens
             WHERE fcm_token = :fcm_token
               AND NOT (user_id = :user_id AND device_id = :device_id)'
        );
        $cleanup->execute([
            ':fcm_token' => $fcmToken,
            ':user_id' => $userId,
            ':device_id' => $deviceId,
        ]);

        $stmt = $pdo->prepare(
            'INSERT INTO device_tokens (user_id, fcm_token, platform, device_id)
             VALUES (:user_id, :fcm_token, :platform, :device_id)
             ON DUPLICATE KEY UPDATE
               fcm_token = VALUES(fcm_token),
               platform = VALUES(platform),
               updated_at = CURRENT_TIMESTAMP'
        );
        $stmt->execute([
            ':user_id' => $userId,
            ':fcm_token' => $fcmToken,
            ':platform' => $platform,
            ':device_id' => $deviceId,
        ]);

        json_response([
            'ok' => true,
            'data' => [
                'user_id' => $userId,
                'device_id' => $deviceId,
                'platform' => $platform,
            ],
        ], 201);
    }

    if ($method === 'DELETE') {
        $deviceId = trim((string)($_GET['device_id'] ?? ''));
        $fcmToken = trim((string)($_GET['fcm_token'] ?? ''));

        if ($deviceId === '' && $fcmToken === '') {
            $body = read_json_body();
            $deviceId = trim((string)($body['device_id'] ?? ''));
            $fcmToken = trim((string)($body['fcm_token'] ?? ''));
        }

        if ($deviceId !== '') {
            $stmt = $pdo->prepare(
                'DELETE FROM device_tokens WHERE user_id = :user_id AND device_id = :device_id'
            );
            $stmt->execute([
                ':user_id' => $userId,
                ':device_id' => $deviceId,
            ]);
        } elseif ($fcmToken !== '') {
            $stmt = $pdo->prepare(
                'DELETE FROM device_tokens WHERE user_id = :user_id AND fcm_token = :fcm_token'
            );
            $stmt->execute([
                ':user_id' => $userId,
                ':fcm_token' => $fcmToken,
            ]);
        } else {
            json_response(['ok' => false, 'message' => 'device_id atau fcm_token wajib diisi.'], 422);
        }

        json_response(['ok' => true]);
    }

    json_response(['ok' => false, 'message' => 'Method tidak diizinkan.'], 405);
} catch (Throwable $e) {
    error_log('devices.php error: ' . $e->getMessage());
    json_response(['ok' => false, 'message' => 'Terjadi kesalahan server.'], 500);
}
