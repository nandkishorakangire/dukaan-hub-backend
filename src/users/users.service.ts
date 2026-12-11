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
import { PaginationQueryDto, paginate, PaginatedResult } from '../common/dto/pagination.dto';
import { AdminListUsersQueryDto, AdminUpdateUserDto } from './dto/admin-user.dto';
import { normalizePhone } from '../common/utils/phone';
import { UploadsService } from '../uploads/uploads.service';
import { UpdateUserDto } from './dto/update-user.dto';
import { PublicUser, publicUserSelect } from './user.select';
import { UsersRepository } from './users.repository';

type CreateUserInput = {
  name: string;
  first_name?: string | null;
  middle_name?: string | null;
  last_name?: string | null;
  email: string;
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
    private readonly repo: UsersRepository,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly uploads: UploadsService,
  ) {}

  findByEmail(email: string) { return this.repo.findByEmail(email.toLowerCase().trim()); }
  findByPhone(phone: string) { return this.repo.findByPhone(normalizePhone(phone)); }
  findByOAuth(provider: string, subject: string) { return this.repo.findByOAuth(provider, subject); }
  findById(id: string): Promise<PublicUser | null> { return this.repo.findPublicById(id) as any; }

  async getById(id: string): Promise<PublicUser> {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  create(data: CreateUserInput) {
    const parts: NameParts =
      data.first_name || data.middle_name || data.last_name
        ? { first_name: data.first_name, middle_name: data.middle_name, last_name: data.last_name }
        : splitName(data.name);

    return this.repo.create({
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
    });
  }

  async update(id: string, dto: UpdateUserDto): Promise<PublicUser> {
    const current = await this.repo.findByIdSelect(id, { name: true, first_name: true, middle_name: true, last_name: true });
    if (!current) throw new NotFoundException('User not found');

    let parts: Required<NameParts> = { first_name: (current as any).first_name ?? '', middle_name: (current as any).middle_name ?? '', last_name: (current as any).last_name ?? '' };
    if (!parts.first_name && !parts.last_name && (current as any).name) {
      parts = splitName((current as any).name);
    }

    let nameTouched = false;
    if (dto.first_name !== undefined) { parts.first_name = dto.first_name.trim(); nameTouched = true; }
    if (dto.middle_name !== undefined) { parts.middle_name = dto.middle_name.trim(); nameTouched = true; }
    if (dto.last_name !== undefined) { parts.last_name = dto.last_name.trim(); nameTouched = true; }

    let name: string | undefined;
    if (nameTouched) {
      name = composeName(parts);
      if (name.length < 2) throw new BadRequestException('Provide at least a first name or a last name');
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

    return this.repo.updateById(id, {
      ...(name !== undefined ? { name } : {}),
      ...(nameTouched ? { first_name: parts.first_name || null, middle_name: parts.middle_name || null, last_name: parts.last_name || null } : {}),
      ...(avatarUrl !== undefined ? { avatar_url: avatarUrl } : {}),
      ...(avatarAssetId !== undefined ? { avatar_asset_id: avatarAssetId } : {}),
    }) as any;
  }

  setPhone(id: string, phone: string): Promise<PublicUser> {
    return this.repo.updateById(id, { phone: normalizePhone(phone) }) as any;
  }

  async setPasswordHash(id: string, passwordHash: string): Promise<void> { await this.repo.updateRaw(id, { password_hash: passwordHash }); }
  async setFirebaseUid(id: string, firebaseUid: string): Promise<void> { await this.repo.updateRaw(id, { firebase_uid: firebaseUid }); }

  linkOAuth(id: string, provider: string, subject: string, avatarUrl?: string | null) {
    return this.repo.updateById(id, { oauth_provider: provider, oauth_subject: subject, ...(avatarUrl ? { avatar_url: avatarUrl } : {}) }) as any;
  }

  async promoteToSeller(id: string): Promise<void> {
    const user = await this.repo.findByIdSelect(id, { role: true, roles: true } as any) as any;
    if (!user || user.roles.includes(Role.seller)) return;
    await this.repo.updateRaw(id, { roles: [...user.roles, Role.seller], ...(user.role === Role.admin ? {} : { role: Role.seller }) });
  }

  async requestEmailChange(userId: string, requestedEmail: string, verificationToken: string) {
    const newEmail = requestedEmail.toLowerCase().trim();
    await verifyVerificationToken(this.jwt, this.config, verificationToken, { target: newEmail, channel: 'email', purpose: 'email-change' });
    const user = await this.repo.findByIdSelect(userId, { email: true } as any) as any;
    if (!user) throw new NotFoundException('User not found');
    if (user.email === newEmail) throw new BadRequestException('That is already your email address');

    const owner = await this.repo.findByEmail(newEmail);
    if (owner) throw new ConflictException('This email is already in use');

    const pending = await this.repo.findPendingEmailChange(userId);
    if (pending) {
      if ((pending as any).new_email === newEmail) return pending;
      throw new ConflictException('You already have a pending email change request');
    }

    return this.repo.createEmailChange({ user_id: userId, current_email: user.email, new_email: newEmail });
  }

  latestEmailChange(userId: string) { return this.repo.latestEmailChange(userId); }
  listEmailChanges(status?: EmailChangeStatus) { return this.repo.listEmailChanges(status); }

  async reviewEmailChange(id: string, adminId: string, approve: boolean) {
    const request = await this.repo.findEmailChangeById(id) as any;
    if (!request) throw new NotFoundException('Email change request not found');
    if (request.status !== EmailChangeStatus.pending) throw new BadRequestException('This request has already been reviewed');

    if (!approve) {
      return this.repo.updateEmailChange(id, { status: EmailChangeStatus.rejected, reviewed_by_id: adminId, reviewed_at: new Date() });
    }

    try {
      return await this.repo.approveEmailChangeTx(request, adminId);
    } catch (e: any) {
      if (e?.message === 'EMAIL_IN_USE') throw new ConflictException('This email is already in use');
      throw e;
    }
  }

  async list(query: PaginationQueryDto): Promise<PaginatedResult<PublicUser>> {
    const where: Prisma.UserWhereInput = {};
    const [data, total] = await this.repo.listUsers(where, query.page, query.limit);
    return paginate(data as any, total as any, query.page, query.limit);
  }

  async adminList(query: AdminListUsersQueryDto): Promise<PaginatedResult<PublicUser>> {
    const search = query.search?.trim();
    const where: Prisma.UserWhereInput = {
      ...(query.role ? { roles: { has: query.role } } : {}),
      ...(query.disabled !== undefined ? { is_disabled: query.disabled } : {}),
      ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }, { phone: { contains: search, mode: 'insensitive' } }] } : {}),
    };
    const [data, total] = await this.repo.listUsers(where, query.page, query.limit);
    return paginate(data as any, total as any, query.page, query.limit);
  }

  async adminGetById(id: string) { return this.getById(id); }

  async adminUpdate(id: string, dto: AdminUpdateUserDto) {
    const user = await this.repo.findByIdSelect(id, { id: true, role: true } as any) as any;
    if (!user) throw new NotFoundException('User not found');

    const data: Prisma.UserUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.roles !== undefined) {
      const roles = Array.from(new Set(dto.roles));
      if (roles.length === 0) throw new BadRequestException('At least one role is required');
      data.roles = roles;
      data.role = roles.includes(Role.admin) ? Role.admin : roles.includes(Role.seller) ? Role.seller : Role.buyer;
    }
    if (dto.is_disabled !== undefined) {
      data.is_disabled = dto.is_disabled;
      data.disabled_at = dto.is_disabled ? new Date() : null;
    }

    if (dto.is_disabled === true) {
      const [, updated] = await this.repo.updateUserWithSessionRevocation(id, data);
      return updated;
    }

    return this.repo.updateById(id, data);
  }
}
