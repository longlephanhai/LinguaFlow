import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import { VideoController } from './video.controller.js';
import { VideoService } from './video.service.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';

describe('VideoController', () => {
  let controller: VideoController;
  let mockVideoService: any;

  beforeEach(() => {
    mockVideoService = {
      getTranscript: vi.fn(),
    };

    controller = new VideoController(mockVideoService as VideoService);
  });

  it('should protect VideoController with JwtAuthGuard', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, VideoController);
    expect(guards).toContain(JwtAuthGuard);
  });

  describe('POST /video/transcript', () => {
    it('should delegate to videoService.getTranscript with default translationLanguage', async () => {
      const dto = { videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', language: 'en' };
      const expectedResult = {
        videoId: 'dQw4w9WgXcQ',
        provider: 'youtube',
        videoTitle: 'Test Video',
        durationSeconds: 212,
        translationLanguage: 'vi',
        segments: [],
      };

      mockVideoService.getTranscript.mockResolvedValue(expectedResult);

      const result = await controller.getTranscript(dto);

      expect(mockVideoService.getTranscript).toHaveBeenCalledWith(dto);
      expect(result).toBe(expectedResult);
    });

    it('should forward explicit translationLanguage (null or string) to videoService.getTranscript', async () => {
      const dto = {
        videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        language: 'en',
        translationLanguage: null,
      };
      const expectedResult = {
        videoId: 'dQw4w9WgXcQ',
        provider: 'youtube',
        videoTitle: 'Test Video',
        durationSeconds: 212,
        translationLanguage: null,
        segments: [],
      };

      mockVideoService.getTranscript.mockResolvedValue(expectedResult);

      const result = await controller.getTranscript(dto);

      expect(mockVideoService.getTranscript).toHaveBeenCalledWith(dto);
      expect(result.translationLanguage).toBeNull();
    });
  });
});
