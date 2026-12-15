import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { CreateServiceBookingDto, UpdateServiceBookingStatusDto } from './dto/service-booking.dto';
import { ServiceBookingsService } from './service-bookings.service';

@ApiTags('service-bookings')
@Controller()
export class ServiceBookingsController {
  constructor(private readonly bookings: ServiceBookingsService) {}

  @Post('service-bookings')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Book a service listing at a scheduled time' })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateServiceBookingDto) {
    return this.bookings.create(user, dto);
  }

  @Roles('admin')
  @Get('admin/service-bookings')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List all service bookings (admin)' })
  adminList(
    @Query('status') status?: string,
    @Query('marketplace_id') marketplaceId?: string,
  ) {
    return this.bookings.listAllAdmin({ status, marketplace_id: marketplaceId });
  }

  @Get('service-bookings/mine')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List bookings made by the current buyer' })
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.bookings.listMine(user);
  }

  @Get('service-bookings/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get one booking (buyer, provider or admin)' })
  getOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.bookings.getByIdForUser(id, user);
  }

  @Get('marketplaces/:marketplace_id/service-bookings')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List bookings for a storefront (owner/admin)' })
  forMarketplace(
    @Param('marketplace_id', ParseUUIDPipe) marketplaceId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.bookings.listForMarketplace(marketplaceId, user);
  }

  @Patch('service-bookings/:id/status')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Confirm/complete/cancel a booking (vendor) or cancel (buyer)' })
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateServiceBookingStatusDto,
  ) {
    return this.bookings.updateStatus(id, user, dto);
  }
}
