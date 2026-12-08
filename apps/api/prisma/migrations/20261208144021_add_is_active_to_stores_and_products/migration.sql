-- AlterTable
ALTER TABLE `products` ADD COLUMN `is_active` BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE `stores` ADD COLUMN `is_active` BOOLEAN NOT NULL DEFAULT true;
