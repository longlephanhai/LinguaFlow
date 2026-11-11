import { Module } from '@nestjs/common';
import { SpatialController } from './spatial.controller.js';
import { SpatialService } from './spatial.service.js';

@Module({
  controllers: [SpatialController],
  providers: [SpatialService],
  exports: [SpatialService],
})
export class SpatialModule {}
