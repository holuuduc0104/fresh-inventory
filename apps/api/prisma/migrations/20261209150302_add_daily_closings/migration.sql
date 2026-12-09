-- CreateTable
CREATE TABLE `daily_closings` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `business_date` DATE NOT NULL,
    `store_id` INTEGER UNSIGNED NOT NULL,
    `product_id` INTEGER UNSIGNED NOT NULL,
    `sales_units` DECIMAL(12, 3) NOT NULL,
    `fulfilled_units` DECIMAL(12, 3) NOT NULL,
    `lost_units` DECIMAL(12, 3) NOT NULL,
    `expired_units` DECIMAL(12, 3) NOT NULL,
    `received_units` DECIMAL(12, 3) NOT NULL,
    `closing_stock` DECIMAL(12, 3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `daily_closings_business_date_idx`(`business_date`),
    INDEX `daily_closings_store_id_idx`(`store_id`),
    INDEX `daily_closings_product_id_idx`(`product_id`),
    UNIQUE INDEX `daily_closings_business_date_store_id_product_id_key`(`business_date`, `store_id`, `product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `daily_closings` ADD CONSTRAINT `daily_closings_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `daily_closings` ADD CONSTRAINT `daily_closings_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
