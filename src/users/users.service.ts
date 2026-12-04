import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { EmailChangeStatus, Prisma, Role } from '@prisma/client';
import { verifyVerificationToken } from '../auth/verification-token';
import { composeName, NameParts, splitName } from '../common/utils/name';
import { PrismaService } from '../prisma/prisma.service';
import { PaginationQueryDto, paginate, PaginatedResult } from '../common/dto/pagination.dto';
import { AdminListUsersQueryDto, AdminUpdateUserDto } from './dto/admin-user.dto';
import { normalizePhone } from '../common/utils/phone';
import { UploadsService } from '../uploads/uploads.service';
import { UpdateUserDto } from './dto/update-user.dto';
import { PublicUser, publicUserSelect } from './user.select';

type CreateUserInput = {
  name: string;
  first_name?: string | null;
  middle_name?: string | null;
  last_name?: string | null;
  email: string;
  /** Absent for phone-only and social accounts. */
  password_hash?: string | null;
  firebase_uid?: string | null;
  phone?: string | null;
  avatar_url?: string | null;
  oauth_provider?: string | null;
  oauth_subject?: string | null;
};

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly uploads: UploadsService,
  ) {}

  findByEmail(email: string) {
    return this.prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
  }

  findByPhone(phone: string) {
    return this.prisma.user.findUnique({ where: { phone: normalizePhone(phone) } });
  }

  findByOAuth(provider: string, subject: string) {
    return this.prisma.user.findFirst({
      where: { oauth_provider: provider, oauth_subject: subject },
      select: publicUserSelect,
    });
  }

  findById(id: string): Promise<PublicUser | null> {
    return this.prisma.user.findUnique({ where: { id }, select: publicUserSelect });
  }

  async getById(id: string): Promise<PublicUser> {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  create(data: CreateUserInput) {
    const parts: NameParts =
      data.first_name || data.middle_name || data.last_name
        ? {
            first_name: data.first_name,
            middle_name: data.middle_name,
            last_name: data.last_name,
          }
        : splitName(data.name);

    return this.prisma.user.create({
      data: {
        name: composeName(parts) || data.name.trim(),
        first_name: parts.first_name?.trim() || null,
        middle_name: parts.middle_name?.trim() || null,
        last_name: parts.last_name?.trim() || null,
        email: data.email.toLowerCase().trim(),
        password_hash: data.password_hash ?? null,
        firebase_uid: data.firebase_uid ?? null,
        phone: data.phone?.trim() || null,
        avatar_url: data.avatar_url ?? null,
        oauth_provider: data.oauth_provider ?? null,
        oauth_subject: data.oauth_subject ?? null,
      },
      select: publicUserSelect,
    });
  }

  async update(id: string, dto: UpdateUserDto): Promise<PublicUser> {
    const current = await this.prisma.user.findUnique({
      where: { id },
      select: {
        name: true,
        first_name: true,
        middle_name: true,
        last_name: true,
      },
    });
    if (!current) throw new NotFoundException('User not found');

    let parts: Required<NameParts> = {
      first_name: current.first_name ?? '',
      middle_name: current.middle_name ?? '',
      last_name: current.last_name ?? '',
    };
    // Rows created before name parts existed only have the composed name.
    if (!parts.first_name && !parts.last_name && current.name) {
      parts = splitName(current.name);
    }

    let nameTouched = false;
    if (dto.first_name !== undefined) {
      parts.first_name = dto.first_name.trim();
      nameTouched = true;
    }
    if (dto.middle_name !== undefined) {
      parts.middle_name = dto.middle_name.trim();
      nameTouched = true;
    }
    if (dto.last_name !== undefined) {
      parts.last_name = dto.last_name.trim();
      nameTouched = true;
    }

    let name: string | undefined;
    if (nameTouched) {
      name = composeName(parts);
      if (name.length < 2) {
        throw new BadRequestException('Provide at least a first name or a last name');
      }
    } else if (dto.name !== undefined) {
      name = dto.name.trim();
      parts = splitName(name);
      nameTouched = true;
    }

    let avatarUrl = dto.avatar_url;
    const avatarAssetId = dto.avatar_asset_id;
    if (avatarAssetId !== undefined) {
      avatarUrl = await this.uploads.resolvePublicAssetUrl(avatarAssetId, id);
    }

    return this.prisma.user.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(nameTouched
          ? {
              first_name: parts.first_name || null,
              middle_name: parts.middle_name || null,
              last_name: parts.last_name || null,
            }
          : {}),
        ...(avatarUrl !== undefined ? { avatar_url: avatarUrl } : {}),
        ...(avatarAssetId !== undefined ? { avatar_asset_id: avatarAssetId } : {}),
      },
      select: publicUserSelect,
    });
  }

  setPhone(id: string, phone: string): Promise<PublicUser> {
    return this.prisma.user.update({
      where: { id },
      data: { phone: normalizePhone(phone) },
      select: publicUserSelect,
    });
  }

  async setPasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.prisma.user.update({ where: { id }, data: { password_hash: passwordHash } });
  }

  async setFirebaseUid(id: string, firebaseUid: string): Promise<void> {
    await this.prisma.user.update({ where: { id }, data: { firebase_uid: firebaseUid } });
  }

  linkOAuth(id: string, provider: string, subject: string, avatarUrl?: string | null) {
    return this.prisma.user.update({
      where: { id },
      data: {
        oauth_provider: provider,
        oauth_subject: subject,
        ...(avatarUrl ? { avatar_url: avatarUrl } : {}),
      },
      select: publicUserSelect,
    });
  }

  /** Adds the seller role without dropping the buyer role. */
  async promoteToSeller(id: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { role: true, roles: true },
    });
    if (!user || user.roles.includes(Role.seller)) return;

    await this.prisma.user.update({
      where: { id },
      data: {
        roles: [...user.roles, Role.seller],
        // Admins stay admins; everyone else gains seller as their primary role.
        ...(user.role === Role.admin ? {} : { role: Role.seller }),
      },
    });
  }

  /* ------------------------------------------------------------------ */
  /* Email change requests (admin approved)                              */
  /* ------------------------------------------------------------------ */

  async requestEmailChange(userId: string, requestedEmail: string, verificationToken: string) {
    const newEmail = requestedEmail.toLowerCase().trim();
    await verifyVerificationToken(this.jwt, this.config, verificationToken, {
      target: newEmail,
      channel: 'email',
      purpose: 'email-change',
    });

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    if (!user) throw new NotFoundException('User not found');
    if (user.email === newEmail) {
      throw new BadRequestException('That is already your email address');
    }

    const owner = await this.prisma.user.findUnique({
      where: { email: newEmail },
      select: { id: true },
    });
    if (owner) throw new ConflictException('This email is already in use');

    const pending = await this.prisma.emailChangeRequest.findFirst({
      where: { user_id: userId, status: EmailChangeStatus.pending },
      orderBy: { created_at: 'desc' },
    });
    if (pending) {
      if (pending.new_email === newEmail) return pending;
      throw new ConflictException('You already have a pending email change request');
    }

    return this.prisma.emailChangeRequest.create({
      data: {
        user_id: userId,
        current_email: user.email,
        new_email: newEmail,
      },
    });
  }

  /** Most recent request, including its review status. */
  latestEmailChange(userId: string) {
    return this.prisma.emailChangeRequest.findFirst({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
    });
  }

  listEmailChanges(status?: EmailChangeStatus) {
    return this.prisma.emailChangeRequest.findMany({
      where: status ? { status } : {},
      orderBy: { created_at: 'asc' },
      include: { user: { select: publicUserSelect } },
    });
  }

  async reviewEmailChange(id: string, adminId: string, approve: boolean) {
    const request = await this.prisma.emailChangeRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Email change request not found');
    if (request.status !== EmailChangeStatus.pending) {
      throw new BadRequestException('This request has already been reviewed');
    }

    if (!approve) {
      return this.prisma.emailChangeRequest.update({
        where: { id },
        data: {
          status: EmailChangeStatus.rejected,
          reviewed_by_id: adminId,
          reviewed_at: new Date(),
        },
        include: { user: { select: publicUserSelect } },
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const owner = await tx.user.findUnique({
        where: { email: request.new_email },
        select: { id: true },
      });
      if (owner && owner.id !== request.user_id) {
        throw new ConflictException('This email is already in use');
      }

      await tx.user.update({
        where: { id: request.user_id },
        data: { email: request.new_email },
      });

      return tx.emailChangeRequest.update({
        where: { id },
        data: {
          status: EmailChangeStatus.approved,
          reviewed_by_id: adminId,
          reviewed_at: new Date(),
        },
        include: { user: { select: publicUserSelect } },
      });
    });
  }

  async list(query: PaginationQueryDto): Promise<PaginatedResult<PublicUser>> {
    const where: Prisma.UserWhereInput = {};
    const [data, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: publicUserSelect,
        orderBy: { created_at: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);
    return paginate(data, total, query.page, query.limit);
  }

  async adminList(query: AdminListUsersQueryDto): Promise<PaginatedResult<PublicUser>> {
    const search = query.search?.trim();
    const where: Prisma.UserWhereInput = {
      ...(query.role ? { roles: { has: query.role } } : {}),
      ...(query.disabled !== undefined ? { is_disabled: query.disabled } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
              { phone: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: publicUserSelect,
        orderBy: { created_at: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);
    return paginate(data, total, query.page, query.limit);
  }

  async adminGetById(id: string) {
    return this.getById(id);
  }

  async adminUpdate(id: string, dto: AdminUpdateUserDto) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: { id: true, role: true } });
    if (!user) throw new NotFoundException('User not found');

    const data: Prisma.UserUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.roles !== undefined) {
      const roles = Array.from(new Set(dto.roles));
      if (roles.length === 0) throw new BadRequestException('At least one role is required');
      data.roles = roles;
      // Keep primary role sensible; preserve admin if present.
      data.role = roles.includes(Role.admin) ? Role.admin : roles.includes(Role.seller) ? Role.seller : Role.buyer;
    }
    if (dto.is_disabled !== undefined) {
      data.is_disabled = dto.is_disabled;
      data.disabled_at = dto.is_disabled ? new Date() : null;
    }

    if (dto.is_disabled === true) {
      const [, updated] = await this.prisma.$transaction([
        this.prisma.refreshToken.updateMany({
          where: { user_id: id, revoked_at: null },
          data: { revoked_at: new Date() },
        }),
        this.prisma.user.update({ where: { id }, data, select: publicUserSelect }),
      ]);
      return updated;
    }

    return this.prisma.user.update({ where: { id }, data, select: publicUserSelect });
  }
}
