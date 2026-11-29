import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import request from 'supertest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard.js';
import { VideoService } from '../src/modules/video/video.service.js';
import { TransformInterceptor } from '../src/core/interceptors/transform.interceptor.js';
import { AllExceptionsFilter } from '../src/core/filters/all-exceptions.filter.js';

describe('VideoController (e2e)', () => {
  let app: INestApplication;
  let mockVideoService: any;

  beforeEach(async () => {
    mockVideoService = {
      getTranscript: vi.fn(),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(VideoService)
      .useValue(mockVideoService)
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          const req = context.switchToHttp().getRequest();
          req.user = {
            userId: 'user-video-123',
            email: 'test@example.com',
            role: 'user',
            permissions: [],
          };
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
    await app.close();
  });

  describe('POST /video/transcript', () => {
    it('should validate request body and reject empty videoUrl', async () => {
      const res = await request(app.getHttpServer())
        .post('/video/transcript')
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('should validate translationLanguage (reject invalid type or > 10 chars)', async () => {
      const invalidTypeRes = await request(app.getHttpServer())
        .post('/video/transcript')
        .send({
          videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          translationLanguage: 123,
        });

      expect(invalidTypeRes.status).toBe(400);
      expect(invalidTypeRes.body.success).toBe(false);
      expect(invalidTypeRes.body.error.code).toBe('VALIDATION_ERROR');

      const tooLongRes = await request(app.getHttpServer())
        .post('/video/transcript')
        .send({
          videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          translationLanguage: 'toolonglang1',
        });

      expect(tooLongRes.status).toBe(400);
      expect(tooLongRes.body.success).toBe(false);
      expect(tooLongRes.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('should accept empty string or "none" translationLanguage through DTO validation', async () => {
      mockVideoService.getTranscript.mockResolvedValue({
        videoId: 'dQw4w9WgXcQ',
        provider: 'youtube',
        videoTitle: 'Sample Video',
        durationSeconds: 212,
        translationLanguage: null,
        segments: [],
      });

      const emptyRes = await request(app.getHttpServer())
        .post('/video/transcript')
        .send({
          videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          translationLanguage: '',
        });

      expect(emptyRes.status).toBe(201);
      expect(emptyRes.body.success).toBe(true);
      expect(emptyRes.body.data.translationLanguage).toBeNull();
      expect(mockVideoService.getTranscript).toHaveBeenCalledWith({
        videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        translationLanguage: '',
      });

      const noneRes = await request(app.getHttpServer())
        .post('/video/transcript')
        .send({
          videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          translationLanguage: 'none',
        });

      expect(noneRes.status).toBe(201);
      expect(noneRes.body.success).toBe(true);
      expect(noneRes.body.data.translationLanguage).toBeNull();
    });

    it('should accept null translationLanguage and return transcript with translationLanguage: null', async () => {
      mockVideoService.getTranscript.mockResolvedValue({
        videoId: 'dQw4w9WgXcQ',
        provider: 'youtube',
        videoTitle: 'Sample Video',
        durationSeconds: 212,
        translationLanguage: null,
        segments: [
          { index: 0, startSeconds: 1.0, endSeconds: 3.5, text: 'Hello world', translation: null },
        ],
      });

      const res = await request(app.getHttpServer())
        .post('/video/transcript')
        .send({
          videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          language: 'en',
          translationLanguage: null,
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.translationLanguage).toBeNull();
      expect(mockVideoService.getTranscript).toHaveBeenCalledWith({
        videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        language: 'en',
        translationLanguage: null,
      });
    });

    it('should return bilingual transcript data wrapped in standard envelope', async () => {
      mockVideoService.getTranscript.mockResolvedValue({
        videoId: 'dQw4w9WgXcQ',
        provider: 'youtube',
        videoTitle: 'Sample Video',
        durationSeconds: 212,
        translationLanguage: 'vi',
        segments: [
          {
            index: 0,
            startSeconds: 1.0,
            endSeconds: 3.5,
            text: 'Hello world',
            translation: 'Xin chào thế giới',
          },
        ],
      });

      const res = await request(app.getHttpServer())
        .post('/video/transcript')
        .send({
          videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          language: 'en',
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.videoId).toBe('dQw4w9WgXcQ');
      expect(res.body.data.translationLanguage).toBe('vi');
      expect(res.body.data.segments).toHaveLength(1);
      expect(res.body.data.segments[0].translation).toBe('Xin chào thế giới');
    });

    it('should return 401 UNAUTHORIZED when JwtAuthGuard is active and no token is provided', async () => {
      const unauthModule: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(VideoService)
        .useValue(mockVideoService)
        .compile();

      const unauthApp = unauthModule.createNestApplication();
      const reflector = unauthApp.get(Reflector);
      unauthApp.useGlobalInterceptors(new TransformInterceptor(reflector));
      unauthApp.useGlobalFilters(new AllExceptionsFilter());
      await unauthApp.init();

      try {
        const res = await request(unauthApp.getHttpServer())
          .post('/video/transcript')
          .send({ videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });

        expect(res.status).toBe(401);
        expect(res.body.success).toBe(false);
        expect(res.body.error.code).toBe('UNAUTHORIZED');
      } finally {
        await unauthApp.close();
      }
    });
  });
});
