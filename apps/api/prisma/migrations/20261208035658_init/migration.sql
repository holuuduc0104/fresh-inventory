-- CreateTable
CREATE TABLE `users` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(120) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `password` VARCHAR(255) NOT NULL,
    `role` ENUM('admin', 'inventory_manager', 'purchasing_staff') NOT NULL,
    `store_id` INTEGER UNSIGNED NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `users_email_key`(`email`),
    INDEX `users_store_id_idx`(`store_id`),
    INDEX `users_role_idx`(`role`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `stores` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `city` VARCHAR(100) NOT NULL,
    `store_type` VARCHAR(16) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `stores_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `products` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `sku` VARCHAR(64) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `category` VARCHAR(64) NOT NULL,
    `is_perishable` BOOLEAN NOT NULL DEFAULT true,
    `unit` VARCHAR(32) NOT NULL DEFAULT 'unit',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `products_sku_key`(`sku`),
    INDEX `products_category_idx`(`category`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `product_parameters` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `product_id` INTEGER UNSIGNED NOT NULL,
    `store_id` INTEGER UNSIGNED NULL,
    `lead_time_days` INTEGER UNSIGNED NOT NULL,
    `shelf_life_days` INTEGER UNSIGNED NOT NULL,
    `shortage_cost` DECIMAL(10, 4) NOT NULL,
    `waste_cost` DECIMAL(10, 4) NOT NULL,
    `order_multiple` INTEGER UNSIGNED NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `product_parameters_store_id_idx`(`store_id`),
    UNIQUE INDEX `product_parameters_product_id_store_id_key`(`product_id`, `store_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `inventory_batches` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `product_id` INTEGER UNSIGNED NOT NULL,
    `store_id` INTEGER UNSIGNED NOT NULL,
    `batch_code` VARCHAR(64) NOT NULL,
    `quantity_received` DECIMAL(12, 3) NOT NULL,
    `quantity_on_hand` DECIMAL(12, 3) NOT NULL,
    `received_at` DATETIME(3) NOT NULL,
    `expiry_date` DATE NOT NULL,
    `purchase_order_item_id` INTEGER UNSIGNED NULL,
    `received_by` INTEGER UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `inventory_batches_store_id_product_id_expiry_date_idx`(`store_id`, `product_id`, `expiry_date`),
    INDEX `inventory_batches_expiry_date_idx`(`expiry_date`),
    INDEX `inventory_batches_purchase_order_item_id_idx`(`purchase_order_item_id`),
    INDEX `inventory_batches_received_by_idx`(`received_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sales_history` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `sale_date` DATE NOT NULL,
    `store_id` INTEGER UNSIGNED NOT NULL,
    `product_id` INTEGER UNSIGNED NOT NULL,
    `unit_sales` DECIMAL(12, 3) NOT NULL,
    `on_promotion` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `sales_history_sale_date_idx`(`sale_date`),
    INDEX `sales_history_product_id_idx`(`product_id`),
    UNIQUE INDEX `sales_history_store_id_product_id_sale_date_key`(`store_id`, `product_id`, `sale_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `store_daily_context` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `store_id` INTEGER UNSIGNED NOT NULL,
    `context_date` DATE NOT NULL,
    `transactions` INTEGER UNSIGNED NOT NULL,
    `holiday_type` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `store_daily_context_store_id_context_date_key`(`store_id`, `context_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `purchase_orders` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `store_id` INTEGER UNSIGNED NOT NULL,
    `created_by` INTEGER UNSIGNED NOT NULL,
    `status` ENUM('draft', 'submitted', 'partially_received', 'received', 'cancelled') NOT NULL DEFAULT 'draft',
    `order_date` DATE NOT NULL,
    `expected_delivery_date` DATE NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `purchase_orders_store_id_status_order_date_idx`(`store_id`, `status`, `order_date`),
    INDEX `purchase_orders_created_by_idx`(`created_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `purchase_order_items` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `purchase_order_id` INTEGER UNSIGNED NOT NULL,
    `product_id` INTEGER UNSIGNED NOT NULL,
    `quantity` DECIMAL(12, 3) NOT NULL,
    `received_quantity` DECIMAL(12, 3) NOT NULL DEFAULT 0,
    `recommendation_id` INTEGER UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `purchase_order_items_recommendation_id_key`(`recommendation_id`),
    INDEX `purchase_order_items_purchase_order_id_idx`(`purchase_order_id`),
    INDEX `purchase_order_items_product_id_idx`(`product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `forecast_runs` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `status` ENUM('running', 'succeeded', 'failed') NOT NULL,
    `trigger_type` ENUM('scheduled', 'manual') NOT NULL,
    `triggered_by` INTEGER UNSIGNED NULL,
    `model_name` VARCHAR(100) NOT NULL,
    `model_version` VARCHAR(64) NOT NULL,
    `origin_date` DATE NOT NULL,
    `rows_written` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finished_at` DATETIME(3) NULL,
    `error_message` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `forecast_runs_origin_date_status_idx`(`origin_date`, `status`),
    INDEX `forecast_runs_triggered_by_idx`(`triggered_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `demand_forecasts` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `run_id` INTEGER UNSIGNED NOT NULL,
    `product_id` INTEGER UNSIGNED NOT NULL,
    `store_id` INTEGER UNSIGNED NOT NULL,
    `target_date` DATE NOT NULL,
    `origin_date` DATE NOT NULL,
    `horizon_days` INTEGER UNSIGNED NOT NULL,
    `p10` DECIMAL(12, 3) NOT NULL,
    `p50` DECIMAL(12, 3) NOT NULL,
    `p90` DECIMAL(12, 3) NOT NULL,
    `model_name` VARCHAR(100) NOT NULL,
    `model_version` VARCHAR(64) NOT NULL,
    `generated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `demand_forecasts_store_id_product_id_target_date_idx`(`store_id`, `product_id`, `target_date`),
    INDEX `demand_forecasts_run_id_idx`(`run_id`),
    INDEX `demand_forecasts_product_id_idx`(`product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `replenishment_recommendations` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `run_id` INTEGER UNSIGNED NOT NULL,
    `product_id` INTEGER UNSIGNED NOT NULL,
    `store_id` INTEGER UNSIGNED NOT NULL,
    `recommendation_date` DATE NOT NULL,
    `recommended_qty` DECIMAL(12, 3) NOT NULL,
    `cover_days` INTEGER UNSIGNED NOT NULL,
    `usable_stock` DECIMAL(12, 3) NOT NULL,
    `order_up_to_level` DECIMAL(12, 3) NOT NULL,
    `target_service_level` DECIMAL(5, 4) NOT NULL,
    `risk_flag` ENUM('normal', 'stockout', 'overstock', 'expiry') NOT NULL,
    `explanation` TEXT NOT NULL,
    `status` ENUM('pending', 'approved', 'edited', 'rejected', 'superseded') NOT NULL DEFAULT 'pending',
    `final_qty` DECIMAL(12, 3) NULL,
    `decided_by` INTEGER UNSIGNED NULL,
    `decided_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `replenishment_recommendations_store_id_product_id_recommenda_idx`(`store_id`, `product_id`, `recommendation_date`),
    INDEX `replenishment_recommendations_status_recommendation_date_idx`(`status`, `recommendation_date`),
    INDEX `replenishment_recommendations_run_id_idx`(`run_id`),
    INDEX `replenishment_recommendations_product_id_idx`(`product_id`),
    INDEX `replenishment_recommendations_decided_by_idx`(`decided_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `users` ADD CONSTRAINT `users_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `product_parameters` ADD CONSTRAINT `product_parameters_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `product_parameters` ADD CONSTRAINT `product_parameters_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `inventory_batches` ADD CONSTRAINT `inventory_batches_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `inventory_batches` ADD CONSTRAINT `inventory_batches_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `inventory_batches` ADD CONSTRAINT `inventory_batches_purchase_order_item_id_fkey` FOREIGN KEY (`purchase_order_item_id`) REFERENCES `purchase_order_items`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `inventory_batches` ADD CONSTRAINT `inventory_batches_received_by_fkey` FOREIGN KEY (`received_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sales_history` ADD CONSTRAINT `sales_history_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sales_history` ADD CONSTRAINT `sales_history_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `store_daily_context` ADD CONSTRAINT `store_daily_context_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `purchase_orders` ADD CONSTRAINT `purchase_orders_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `purchase_orders` ADD CONSTRAINT `purchase_orders_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `purchase_order_items` ADD CONSTRAINT `purchase_order_items_purchase_order_id_fkey` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `purchase_order_items` ADD CONSTRAINT `purchase_order_items_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `purchase_order_items` ADD CONSTRAINT `purchase_order_items_recommendation_id_fkey` FOREIGN KEY (`recommendation_id`) REFERENCES `replenishment_recommendations`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `forecast_runs` ADD CONSTRAINT `forecast_runs_triggered_by_fkey` FOREIGN KEY (`triggered_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `demand_forecasts` ADD CONSTRAINT `demand_forecasts_run_id_fkey` FOREIGN KEY (`run_id`) REFERENCES `forecast_runs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `demand_forecasts` ADD CONSTRAINT `demand_forecasts_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `demand_forecasts` ADD CONSTRAINT `demand_forecasts_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `replenishment_recommendations` ADD CONSTRAINT `replenishment_recommendations_run_id_fkey` FOREIGN KEY (`run_id`) REFERENCES `forecast_runs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `replenishment_recommendations` ADD CONSTRAINT `replenishment_recommendations_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `replenishment_recommendations` ADD CONSTRAINT `replenishment_recommendations_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `replenishment_recommendations` ADD CONSTRAINT `replenishment_recommendations_decided_by_fkey` FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
