import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';

const USER_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  storeId: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class UsersService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.user.findMany({
      orderBy: { id: 'asc' },
      select: USER_SELECT,
    });
  }

  async create(dto: CreateUserDto) {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (existing) {
      throw new ConflictException(`User with email "${dto.email}" already exists`);
    }

    const storeId = dto.store_id ?? null;
    if (storeId !== null) {
      const store = await this.prisma.store.findUnique({
        where: { id: storeId },
      });
      if (!store) {
        throw new NotFoundException(`Store ${storeId} not found`);
      }
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    return this.prisma.user.create({
      data: {
        name: dto.name,
        email: dto.email,
        password: passwordHash,
        role: dto.role,
        storeId,
        isActive: true,
      },
      select: USER_SELECT,
    });
  }

  async update(id: number, dto: UpdateUserDto, actorUserId: number) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`User ${id} not found`);
    }

    if (id === actorUserId) {
      if (dto.role !== undefined && dto.role !== UserRole.admin) {
        throw new BadRequestException('Admin cannot demote their own role');
      }
      if (dto.is_active === false) {
        throw new BadRequestException('Admin cannot deactivate their own account');
      }
    }

    const removesAdmin =
      existing.role === UserRole.admin &&
      existing.isActive &&
      ((dto.role !== undefined && dto.role !== UserRole.admin) ||
        dto.is_active === false);
    if (removesAdmin) {
      const activeAdmins = await this.prisma.user.count({
        where: { role: UserRole.admin, isActive: true },
      });
      if (activeAdmins <= 1) {
        throw new ConflictException('At least one active administrator is required.');
      }
    }

    if (dto.store_id !== undefined && dto.store_id !== null) {
      const store = await this.prisma.store.findUnique({
        where: { id: dto.store_id },
      });
      if (!store) {
        throw new NotFoundException(`Store ${dto.store_id} not found`);
      }
    }

    return this.prisma.user.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.role !== undefined ? { role: dto.role } : {}),
        ...(dto.is_active !== undefined ? { isActive: dto.is_active } : {}),
        ...(dto.store_id !== undefined ? { storeId: dto.store_id } : {}),
      },
      select: USER_SELECT,
    });
  }

  async resetPassword(id: number, dto: ResetPasswordDto) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`User ${id} not found`);
    }

    const passwordHash = await bcrypt.hash(dto.new_password, 10);
    await this.prisma.user.update({
      where: { id },
      data: { password: passwordHash },
    });
    return { message: 'Password reset successfully' };
  }
}
