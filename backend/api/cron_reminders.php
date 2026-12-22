<?php
declare(strict_types=1);

/**
 * DUITKU Cron Reminders (H-3, H-1, Jatuh Tempo Hari Ini)
 * Jalankan via cPanel Cron Jobs setiap hari pukul 08:00 WIB:
 *   0 1 * * * php /home/mkversem/api-duitku/api/cron_reminders.php >/dev/null 2>&1
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('Forbidden');
}

require_once __DIR__ . '/bootstrap.php'; // menyediakan $pdo
require_once __DIR__ . '/fcm.php';

$today = new DateTimeImmutable('today', new DateTimeZone('Asia/Jakarta'));
$todayStr = $today->format('Y-m-d');
$targets = [3, 1, 0];

function should_send_once(PDO $pdo, string $userId, string $type, string $entityId, string $tag, string $sentDate): bool
{
    $stmt = $pdo->prepare(
        'INSERT IGNORE INTO notification_logs (user_id, entity_type, entity_id, reminder_tag, sent_date)
         VALUES (:user_id, :entity_type, :entity_id, :reminder_tag, :sent_date)'
    );
    $stmt->execute([
        ':user_id' => $userId,
        ':entity_type' => $type,
        ':entity_id' => $entityId,
        ':reminder_tag' => $tag,
        ':sent_date' => $sentDate,
    ]);
    return $stmt->rowCount() > 0;
}

foreach ($targets as $daysLeft) {
    $dueDate = $today->modify("+{$daysLeft} days")->format('Y-m-d');
    $tag = $daysLeft === 0 ? 'due_today' : "h_minus_{$daysLeft}";

    // 1. Utang & Piutang belum lunas
    $debtStmt = $pdo->prepare(
        'SELECT id, user_id, person, note, amount, type, due_date
         FROM debts
         WHERE is_paid = 0 AND due_date = :due_date'
    );
    $debtStmt->execute([':due_date' => $dueDate]);
    foreach ($debtStmt->fetchAll(PDO::FETCH_ASSOC) as $debt) {
        if (should_send_once($pdo, (string)$debt['user_id'], 'debt', (string)$debt['id'], $tag, $todayStr)) {
            fcm_notify_debt_reminder($pdo, (string)$debt['user_id'], $debt, $daysLeft);
        }
    }

    // 2. Tagihan belum lunas
    $billStmt = $pdo->prepare(
        'SELECT id, user_id, title, amount, due_date
         FROM bills
         WHERE is_paid = 0 AND due_date = :due_date'
    );
    $billStmt->execute([':due_date' => $dueDate]);
    foreach ($billStmt->fetchAll(PDO::FETCH_ASSOC) as $bill) {
        if (should_send_once($pdo, (string)$bill['user_id'], 'bill', (string)$bill['id'], $tag, $todayStr)) {
            fcm_notify_bill_reminder($pdo, (string)$bill['user_id'], $bill, $daysLeft);
        }
    }
}

echo "OK {$todayStr}\n";
