import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AdminEmailChangeController, AdminUsersController, UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [JwtModule.register({})],
  controllers: [UsersController, AdminEmailChangeController, AdminUsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
