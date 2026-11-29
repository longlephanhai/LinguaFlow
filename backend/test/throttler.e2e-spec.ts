import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import request from 'supertest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard.js';
import { VocabularyService } from '../src/modules/vocabulary/vocabulary.service.js';
import { TransformInterceptor } from '../src/core/interceptors/transform.interceptor.js';
import { AllExceptionsFilter } from '../src/core/filters/all-exceptions.filter.js';

describe('UserThrottlerGuard (e2e)', () => {
  let app: INestApplication;
  let mockVocabService: any;
  const originalLookupLimit = process.env.THROTTLE_LOOKUP_LIMIT;

  beforeEach(async () => {
    process.env.THROTTLE_LOOKUP_LIMIT = '2';

    mockVocabService = {
      lookup: vi.fn().mockResolvedValue({
        lemma: 'scale',
        meaning: 'to expand proportionally',
        example: 'We need to scale.',
        cached: false,
      }),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(VocabularyService)
      .useValue(mockVocabService)
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          const req = context.switchToHttp().getRequest();
          const testUser = req.headers['x-test-user'] as string | undefined;
          if (!testUser) {
            return false;
          }
          req.user = { userId: testUser, email: `${testUser}@example.com` };
          return true;
        },
      })
      .compile();

    app = moduleFixture.createNestApplication();
    const reflector = app.get(Reflector);
    app.useGlobalInterceptors(new TransformInterceptor(reflector));
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    if (originalLookupLimit === undefined) {
      delete process.env.THROTTLE_LOOKUP_LIMIT;
    } else {
      process.env.THROTTLE_LOOKUP_LIMIT = originalLookupLimit;
    }
    await app.close();
  });

  it('tracks rate limits per userId and returns 429 RATE_LIMITED when exceeded', async () => {
    const payload = {
      selectedText: 'scale',
      contextText: 'We need to scale this system.',
      sourceUrl: 'https://example.com',
    };

    await request(app.getHttpServer())
      .post('/vocabulary/lookup')
      .set('x-test-user', 'user-a')
      .send(payload)
      .expect(201);

    await request(app.getHttpServer())
      .post('/vocabulary/lookup')
      .set('x-test-user', 'user-a')
      .send(payload)
      .expect(201);

    // 3rd request from user-a exceeds limit of 2 -> 429 RATE_LIMITED
    const throttledRes = await request(app.getHttpServer())
      .post('/vocabulary/lookup')
      .set('x-test-user', 'user-a')
      .send(payload)
      .expect(429);

    expect(throttledRes.body.success).toBe(false);
    expect(throttledRes.body.error.code).toBe('RATE_LIMITED');

    // Different userId from same IP is NOT throttled
    await request(app.getHttpServer())
      .post('/vocabulary/lookup')
      .set('x-test-user', 'user-b')
      .send(payload)
      .expect(201);
  });
});
