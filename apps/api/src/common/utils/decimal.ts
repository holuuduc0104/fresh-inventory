import { Prisma } from '@prisma/client';

export const ZERO = new Prisma.Decimal(0);

export function toDecimal(value: Prisma.Decimal.Value | null | undefined): Prisma.Decimal {
  if (value === null || value === undefined) return ZERO;
  return new Prisma.Decimal(value);
}

export function round3(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
}

export function toNum3(value: Prisma.Decimal): number {
  return Number(round3(value).toFixed(3));
}
