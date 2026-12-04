import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { AuditService } from '../audit/audit.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { CategoriesService } from './categories.service';
import {
  CreateCategoryDto,
  UpdateCategoryDto,
  UpdateCategoryIconModeDto,
} from './dto/category.dto';

@ApiTags('categories')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List categories' })
  list() {
    return this.categories.list();
  }

  @Public()
  @Get('tree')
  @ApiOperation({ summary: 'List categories as a nested tree' })
  tree() {
    return this.categories.tree();
  }

  @Public()
  @Get('icon-mode')
  @ApiOperation({ summary: 'Get the admin-configured category icon mode' })
  iconMode() {
    return this.categories.getCategoryIconMode();
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Get a category by id' })
  byId(@Param('id', ParseUUIDPipe) id: string) {
    return this.categories.getById(id);
  }
}

@ApiTags('categories')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('all')
@Controller('admin/categories')
export class AdminCategoriesController {
  constructor(
    private readonly categories: CategoriesService,
    private readonly audit: AuditService,
  ) {}

  @Patch('icon-mode')
  @ApiOperation({ summary: 'Set the category icon mode (admin)' })
  async setIconMode(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateCategoryIconModeDto) {
    const result = await this.categories.setCategoryIconMode(dto.mode);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'category.icon_mode.update',
      entityType: 'category',
      details: { mode: dto.mode },
    });
    return result;
  }

  @Post()
  @ApiOperation({ summary: 'Create a category (admin)' })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateCategoryDto) {
    const result = await this.categories.create(dto);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'category.create',
      entityType: 'category',
      entityId: (result as any).id,
      details: dto as any,
    });
    return result;
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a category (admin)' })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    const result = await this.categories.update(id, dto);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'category.update',
      entityType: 'category',
      entityId: id,
      details: dto as any,
    });
    return result;
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a category (admin)' })
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    const result = await this.categories.remove(id);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'category.delete',
      entityType: 'category',
      entityId: id,
    });
    return result;
  }
}
