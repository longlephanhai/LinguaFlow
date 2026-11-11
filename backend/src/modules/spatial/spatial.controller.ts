import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ResponseMessage } from '../../core/decorators/response-message.decorator.js';
import { SpatialService } from './spatial.service.js';

@Controller('spatial')
@UseGuards(JwtAuthGuard)
export class SpatialController {
  constructor(private readonly spatialService: SpatialService) {}

  @Get('scenarios')
  @ResponseMessage('Spatial scenarios retrieved successfully')
  async getScenarios() {
    return this.spatialService.getScenarios();
  }

  @Get('scenarios/:id')
  @ResponseMessage('Spatial scenario retrieved successfully')
  async getScenarioById(@Param('id') id: string) {
    return this.spatialService.getScenarioById(id);
  }
}
