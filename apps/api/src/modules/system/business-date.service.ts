import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';

export const BUSINESS_DATE_KEY = 'business_date';
export const DEFAULT_BUSINESS_DATE = '2017-07-18';

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

@Injectable()
export class BusinessDateService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async getBusinessDate(): Promise<Date> {
    const setting = await this.prisma.systemSetting.findUnique({
      where: { key: BUSINESS_DATE_KEY },
    });
    const raw = setting?.value ?? DEFAULT_BUSINESS_DATE;
    return new Date(`${raw.slice(0, 10)}T00:00:00.000Z`);
  }

  async getBusinessDateInfo() {
    const [setting, range] = await Promise.all([
      this.prisma.systemSetting.findUnique({ where: { key: BUSINESS_DATE_KEY } }),
      this.prisma.salesHistory.aggregate({
        _min: { saleDate: true },
        _max: { saleDate: true },
      }),
    ]);

    const businessDate = setting?.value ?? DEFAULT_BUSINESS_DATE;
    return {
      business_date: businessDate,
      min_date: range._min.saleDate ? toIsoDate(range._min.saleDate) : null,
      max_date: range._max.saleDate ? toIsoDate(range._max.saleDate) : null,
    };
  }

  async setBusinessDate(dateStr: string) {
    const parsed = new Date(`${dateStr}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || toIsoDate(parsed) !== dateStr) {
      throw new BadRequestException(`Invalid calendar date: ${dateStr}`);
    }

    const range = await this.prisma.salesHistory.aggregate({
      _min: { saleDate: true },
      _max: { saleDate: true },
    });

    if (!range._min.saleDate || !range._max.saleDate) {
      throw new BadRequestException('Cannot validate business_date: sales_history is empty');
    }

    const minStr = toIsoDate(range._min.saleDate);
    const maxStr = toIsoDate(range._max.saleDate);
    if (dateStr < minStr || dateStr > maxStr) {
      throw new BadRequestException(
        `business_date ${dateStr} must be within sales_history range [${minStr}, ${maxStr}]`,
      );
    }

    await this.prisma.systemSetting.upsert({
      where: { key: BUSINESS_DATE_KEY },
      update: { value: dateStr },
      create: { key: BUSINESS_DATE_KEY, value: dateStr },
    });

    return {
      business_date: dateStr,
      min_date: minStr,
      max_date: maxStr,
    };
  }
}
