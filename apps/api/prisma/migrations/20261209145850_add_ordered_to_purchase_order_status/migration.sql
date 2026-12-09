-- AlterTable
ALTER TABLE `purchase_orders` MODIFY `status` ENUM('draft', 'submitted', 'ordered', 'partially_received', 'received', 'cancelled') NOT NULL DEFAULT 'draft';
