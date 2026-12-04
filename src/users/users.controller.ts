import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { AdminListUsersQueryDto, AdminUpdateUserDto } from './dto/admin-user.dto';
import { ListEmailChangesQueryDto, RequestEmailChangeDto } from './dto/email-change.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { AuditService } from '../audit/audit.service';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get the signed-in user profile' })
  me(@CurrentUser('id') userId: string) {
    return this.users.getById(userId);
  }

  @Patch('me')
  @ApiOperation({ summary: 'Update the signed-in user profile' })
  update(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateUserDto) {
    return this.users.update(user.id, dto);
  }

  @Get('me/email-change')
  @ApiOperation({ summary: 'Get the latest email change request for the signed-in user' })
  latestEmailChange(@CurrentUser('id') userId: string) {
    return this.users.latestEmailChange(userId);
  }

  @Post('me/email-change')
  @ApiOperation({
    summary: 'Request an email change with a verified address; a DukaanHub admin must approve it',
  })
  requestEmailChange(@CurrentUser('id') userId: string, @Body() dto: RequestEmailChangeDto) {
    return this.users.requestEmailChange(userId, dto.email, dto.verification_token);
  }
}

@ApiTags('users')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('all')
@Controller('admin/email-change-requests')
export class AdminEmailChangeController {
  constructor(
    private readonly users: UsersService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List email change requests awaiting or after review' })
  async list(@CurrentUser() actor: AuthenticatedUser, @Query() query: ListEmailChangesQueryDto) {
    const result = await this.users.listEmailChanges(query.status);
    await this.audit.log({ actorId: actor.id, actorName: actor.name, actorType: actor.role, source: 'api', action: 'email_change.read', entityType: 'email_change_request', details: { status: query.status } as any }).catch(() => undefined);
    return result;
  }

  @Post(':id/approve')
  @ApiOperation({ summary: 'Approve an email change and apply the new address' })
  async approve(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.users.reviewEmailChange(id, admin.id, true);
    await this.audit.log({ actorId: admin.id, actorName: admin.name, actorType: admin.role, source: 'api', action: 'email_change.approve', entityType: 'email_change_request', entityId: id });
    return result;
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Reject an email change request' })
  async reject(@CurrentUser() admin: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    const result = await this.users.reviewEmailChange(id, admin.id, false);
    await this.audit.log({ actorId: admin.id, actorName: admin.name, actorType: admin.role, source: 'api', action: 'email_change.reject', entityType: 'email_change_request', entityId: id });
    return result;
  }
}

@ApiTags('users')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('all')
@Controller('admin/users')
export class AdminUsersController {
  constructor(
    private readonly users: UsersService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List users (admin)' })
  async list(@CurrentUser() actor: AuthenticatedUser, @Query() query: AdminListUsersQueryDto) {
    const result = await this.users.adminList(query);
    await this.audit.log({ actorId: actor.id, actorName: actor.name, actorType: actor.role, source: 'api', action: 'user.read', entityType: 'user', details: { page: query.page, limit: query.limit, hasFilters: !!(query.search || query.role) } as any });
    return result;
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get user by id (admin)' })
  async byId(@CurrentUser() actor: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    const result = await this.users.adminGetById(id);
    await this.audit.log({ actorId: actor.id, actorName: actor.name, actorType: actor.role, source: 'api', action: 'user.read_detail', entityType: 'user', entityId: id });
    return result;
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update user roles/profile (admin)' })
  async update(@CurrentUser() actor: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AdminUpdateUserDto) {
    const result = await this.users.adminUpdate(id, dto);
    await this.audit.log({ actorId: actor.id, actorName: actor.name, actorType: actor.role, source: 'api', action: 'user.update', entityType: 'user', entityId: id, details: dto as any });
    return result;
  }
}
