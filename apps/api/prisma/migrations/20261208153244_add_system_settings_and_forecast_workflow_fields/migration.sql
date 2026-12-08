-- AlterTable
ALTER TABLE `forecast_runs` ADD COLUMN `skipped_count` INTEGER UNSIGNED NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `replenishment_recommendations` ADD COLUMN `decision_reason` TEXT NULL,
    ADD COLUMN `edited_at` DATETIME(3) NULL,
    ADD COLUMN `edited_by` INTEGER UNSIGNED NULL;

-- CreateTable
CREATE TABLE `system_settings` (
    `key` VARCHAR(64) NOT NULL,
    `value` VARCHAR(255) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `replenishment_recommendations_edited_by_idx` ON `replenishment_recommendations`(`edited_by`);

-- AddForeignKey
ALTER TABLE `replenishment_recommendations` ADD CONSTRAINT `replenishment_recommendations_edited_by_fkey` FOREIGN KEY (`edited_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
