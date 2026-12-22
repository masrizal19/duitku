-- DUITKU: Tabel token perangkat FCM & log deduplikasi pengingat jatuh tempo
-- Database: mkversem_database-duitku (MySQL 8+ / MariaDB 10.6+)

CREATE TABLE IF NOT EXISTS `device_tokens` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` VARCHAR(128) NOT NULL,
  `fcm_token` VARCHAR(512) NOT NULL,
  `platform` ENUM('android', 'ios', 'web') NOT NULL DEFAULT 'android',
  `device_id` VARCHAR(128) NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_device_tokens_user_device` (`user_id`, `device_id`),
  KEY `idx_device_tokens_user` (`user_id`),
  KEY `idx_device_tokens_token` (`fcm_token`(191))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notification_logs` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` VARCHAR(128) NOT NULL,
  `entity_type` ENUM('debt', 'bill', 'transaction') NOT NULL,
  `entity_id` VARCHAR(128) NOT NULL,
  `reminder_tag` VARCHAR(32) NOT NULL,
  `sent_date` DATE NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_notif_dedup` (`user_id`, `entity_type`, `entity_id`, `reminder_tag`, `sent_date`),
  KEY `idx_notif_user_date` (`user_id`, `sent_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
