import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'List my notifications' })
  list(@CurrentUser() user: AuthenticatedUser, @Query('page') page = '1', @Query('limit') limit = '20', @Query('unreadOnly') unreadOnly = 'false') {
    return this.notifications.listForUser(user.id, { page: Math.max(1, Number(page) || 1), limit: Math.min(100, Math.max(1, Number(limit) || 20)), unreadOnly: unreadOnly === 'true' });
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Unread notification count' })
  unreadCount(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.unreadCount(user.id);
  }

  @Get('preferences')
  @ApiOperation({ summary: 'Get my notification preferences' })
  getPreferences(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.getPreferences(user.id);
  }

  @Patch('preferences')
  @ApiOperation({ summary: 'Update my notification preferences/routing' })
  updatePreferences(@CurrentUser() user: AuthenticatedUser, @Body() body: any) {
    return this.notifications.upsertPreferences(user.id, body || {});
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark notification as read' })
  markRead(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.markRead(user.id, id);
  }

  @Post('read-all')
  @ApiOperation({ summary: 'Mark all notifications as read' })
  markAllRead(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.markAllRead(user.id);
  }

  @Public()
  @Get('push-config')
  @ApiOperation({ summary: 'Get public push configuration (no secrets)' })
  getPushConfig() {
    return this.notifications.getPublicPushConfig();
  }

  @Get('push-tokens')
  @ApiOperation({ summary: 'List my registered push tokens' })
  listPushTokens(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.listPushTokens(user.id);
  }

  @Post('push-tokens')
  @ApiOperation({ summary: 'Register/upsert a push device token' })
  registerPushToken(@CurrentUser() user: AuthenticatedUser, @Body() body: { token: string; platform: string; provider?: string; device_id?: string }) {
    return this.notifications.registerPushToken(user.id, body);
  }

  @Delete('push-tokens')
  @ApiOperation({ summary: 'Disable a push device token' })
  unregisterPushToken(@CurrentUser() user: AuthenticatedUser, @Body() body: { token: string }) {
    return this.notifications.unregisterPushToken(user.id, body.token);
  }
}
