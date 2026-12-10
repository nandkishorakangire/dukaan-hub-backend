import { Body, Controller, Get, Ip, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { MonitorAuthGuard } from './monitor-auth.guard';
import { MonitorPublic, MonitorRoles } from './monitor-auth.decorators';
import { MonitorAuthService } from './monitor-auth.service';

@ApiTags('monitor-auth')
@Controller('monitor/auth')
@Public() // bypass main app JWT guard; MonitorAuthGuard enforces monitor auth
@UseGuards(MonitorAuthGuard)
export class MonitorAuthController {
  constructor(private readonly auth: MonitorAuthService) {}

  @MonitorPublic()
  @Post('login')
  login(@Body() body: { email?: string; password?: string }, @Req() req: any, @Ip() ip: string) {
    return this.auth.login({ ...body, ip, userAgent: req?.headers?.['user-agent'] });
  }

  @MonitorPublic()
  @Post('refresh')
  refresh(@Body() body: { refreshToken?: string }, @Req() req: any, @Ip() ip: string) {
    return this.auth.refresh({ ...body, ip, userAgent: req?.headers?.['user-agent'] });
  }

  @ApiBearerAuth()
  @Get('me')
  me(@Req() req: any) {
    return this.auth.me(req.monitorUser.sub);
  }

  @ApiBearerAuth()
  @Post('logout')
  logout(@Req() req: any) {
    return this.auth.logout(req.monitorUser.sessionId);
  }

  @ApiBearerAuth()
  @MonitorRoles('system_admin')
  @Get('users')
  listUsers() {
    return this.auth.listUsers();
  }

  @ApiBearerAuth()
  @MonitorRoles('system_admin')
  @Post('users')
  createUser(@Req() req: any, @Body() body: { email?: string; name?: string; password?: string; role?: 'admin' | 'system_admin' }) {
    return this.auth.createUser(req.monitorUser, body);
  }

  @ApiBearerAuth()
  @MonitorRoles('system_admin')
  @Patch('users/:id')
  updateUser(@Req() req: any, @Param('id') id: string, @Body() body: { name?: string; role?: 'admin' | 'system_admin'; isActive?: boolean; password?: string }) {
    return this.auth.updateUser(req.monitorUser, id, body);
  }
}
