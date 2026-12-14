import { Test, TestingModule } from '@nestjs/testing';
import { Reflector } from '@nestjs/core';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { RESPONSE_MESSAGE } from './core/decorators/response-message.decorator.js';

describe('AppController', () => {
  let appController: AppController;
  let reflector: Reflector;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();

    appController = app.get<AppController>(AppController);
    reflector = new Reflector();
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(appController.getHello()).toBe('Hello World!');
    });
  });

  describe('health', () => {
    it('should return status ok with an ISO timestamp', () => {
      const result = appController.getHealth();
      expect(result.status).toBe('ok');
      expect(typeof result.timestamp).toBe('string');
      expect(Number.isNaN(Date.parse(result.timestamp))).toBe(false);
    });

    it('should decorate getHealth with ResponseMessage("OK") and SkipThrottle', () => {
      const handler = AppController.prototype.getHealth;
      expect(reflector.get<string>(RESPONSE_MESSAGE, handler)).toBe('OK');
      expect(Reflect.getMetadata('THROTTLER:SKIPdefault', handler)).toBe(true);
    });
  });
});
