import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CreateStoreDto } from './dto/create-store.dto.js';
import { UpdateStoreDto } from './dto/update-store.dto.js';

@Injectable()
export class StoresService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.store.findMany({
      where: { isActive: true },
      orderBy: { id: 'asc' },
    });
  }

  async findOne(id: number) {
    const store = await this.prisma.store.findUnique({ where: { id } });
    if (!store) {
      throw new NotFoundException(`Store ${id} not found`);
    }
    return store;
  }

  async create(dto: CreateStoreDto) {
    const existing = await this.prisma.store.findUnique({
      where: { code: dto.code },
    });
    if (existing) {
      throw new ConflictException(`Store code "${dto.code}" already exists`);
    }
    return this.prisma.store.create({
      data: {
        code: dto.code,
        name: dto.name,
        city: dto.city,
        storeType: dto.store_type,
        isActive: true,
      },
    });
  }

  async update(id: number, dto: UpdateStoreDto) {
    await this.findOne(id);
    if (dto.code !== undefined) {
      const existing = await this.prisma.store.findUnique({
        where: { code: dto.code },
      });
      if (existing && existing.id !== id) {
        throw new ConflictException(`Store code "${dto.code}" already exists`);
      }
    }
    return this.prisma.store.update({
      where: { id },
      data: {
        ...(dto.code !== undefined ? { code: dto.code } : {}),
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.city !== undefined ? { city: dto.city } : {}),
        ...(dto.store_type !== undefined ? { storeType: dto.store_type } : {}),
        ...(dto.is_active !== undefined ? { isActive: dto.is_active } : {}),
      },
    });
  }

  async softDelete(id: number) {
    await this.findOne(id);
    return this.prisma.store.update({
      where: { id },
      data: { isActive: false },
    });
  }
}
