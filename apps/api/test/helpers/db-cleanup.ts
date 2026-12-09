import { PrismaClient } from '@prisma/client';

const SEED_USER_EMAILS = [
  'admin@freshinventory.local',
  'manager@freshinventory.local',
  'purchasing@freshinventory.local',
  'purchasing2@freshinventory.local',
];

/**
 * Clean operational tables and any extra test-created master records
 * while preserving the minimal seeded stores, products, users, and default parameters.
 */
export async function resetTestOperationalData(prisma: PrismaClient): Promise<void> {
  await prisma.dailyClosing.deleteMany();
  await prisma.inventoryBatch.deleteMany();
  await prisma.purchaseOrderItem.deleteMany();
  await prisma.purchaseOrder.deleteMany();
  await prisma.replenishmentRecommendation.deleteMany();
  await prisma.demandForecast.deleteMany();
  await prisma.forecastRun.deleteMany();

  // Remove store-specific overrides and any extra users/products/stores created during tests
  await prisma.productParameter.deleteMany({
    where: { storeId: { not: null } },
  });
  await prisma.user.deleteMany({
    where: { email: { notIn: SEED_USER_EMAILS } },
  });
  await prisma.user.updateMany({
    where: { email: { in: SEED_USER_EMAILS } },
    data: { isActive: true },
  });
  await prisma.store.updateMany({
    data: { isActive: true },
  });
  await prisma.product.updateMany({
    data: { isActive: true },
  });
  await prisma.systemSetting.upsert({
    where: { key: 'business_date' },
    update: { value: '2017-07-18' },
    create: { key: 'business_date', value: '2017-07-18' },
  });
}
