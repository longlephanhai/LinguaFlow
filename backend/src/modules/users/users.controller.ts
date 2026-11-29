import {
  Controller,
  Get,
  NotFoundException,
  UnauthorizedException,
  Patch,
  Body,
  UseGuards,
} from '@nestjs/common';
import { UsersService } from './users.service.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UpdateSettingsDto } from './dto/update-settings.dto.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { User } from './schemas/user.schema.js';

@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  private requireUserId(userId?: string): string {
    if (!userId) {
      throw new UnauthorizedException('User is not authenticated');
    }
    return userId;
  }

  private sanitizeUser(user: User) {
    const {
      passwordHash: _passwordHash,
      refreshTokenHash: _refreshTokenHash,
      ...result
    } = user.toObject();
    return result;
  }

  @Get('me')
  async getMe(@CurrentUser('userId') userId?: string) {
    const targetId = this.requireUserId(userId);
    const user = await this.usersService.findById(targetId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    return this.sanitizeUser(user);
  }

  @Patch('me')
  async updateMe(
    @CurrentUser('userId') userId: string | undefined,
    @Body() updateUserDto: UpdateUserDto,
  ) {
    const targetId = this.requireUserId(userId);
    const user = await this.usersService.update(targetId, { ...updateUserDto });
    return this.sanitizeUser(user);
  }

  @Patch('me/settings')
  async updateMySettings(
    @CurrentUser('userId') userId: string | undefined,
    @Body() updateSettingsDto: UpdateSettingsDto,
  ) {
    const targetId = this.requireUserId(userId);
    const user = await this.usersService.findById(targetId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const userObj = user.toObject();
    const updatedUser = await this.usersService.update(targetId, {
      settings: {
        ...userObj.settings,
        ...updateSettingsDto,
      },
    });

    return this.sanitizeUser(updatedUser);
  }
}
