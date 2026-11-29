import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { VideoService } from './video.service.js';

describe('VideoService', () => {
  let service: VideoService;
  let mockVideoTranscriptModel: any;

  beforeEach(() => {
    mockVideoTranscriptModel = {
      findOne: vi.fn(),
      findOneAndUpdate: vi.fn(),
    };

    service = new VideoService(mockVideoTranscriptModel as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('extractYouTubeVideoId', () => {
    it('should extract ID from standard watch URL', () => {
      expect(
        service.extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
      ).toBe('dQw4w9WgXcQ');
    });

    it('should extract ID with query params', () => {
      expect(
        service.extractYouTubeVideoId('https://www.youtube.com/watch?t=10s&v=dQw4w9WgXcQ&feature=share'),
      ).toBe('dQw4w9WgXcQ');
    });

    it('should extract ID from youtu.be short URL', () => {
      expect(
        service.extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=4'),
      ).toBe('dQw4w9WgXcQ');
    });

    it('should extract ID from embed and shorts URLs', () => {
      expect(
        service.extractYouTubeVideoId('https://www.youtube.com/embed/dQw4w9WgXcQ'),
      ).toBe('dQw4w9WgXcQ');
      expect(
        service.extractYouTubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'),
      ).toBe('dQw4w9WgXcQ');
    });

    it('should accept raw 11-char video ID', () => {
      expect(service.extractYouTubeVideoId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    });

    it('should return null for invalid URL', () => {
      expect(service.extractYouTubeVideoId('https://example.com/video')).toBeNull();
      expect(service.extractYouTubeVideoId('')).toBeNull();
    });
  });

  describe('getTranscript', () => {
    it('should throw BadRequestException if URL is invalid', async () => {
      await expect(
        service.getTranscript({ videoUrl: 'https://example.com/not-youtube' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should return cached transcript directly when translationLanguage matches', async () => {
      const cached = {
        videoId: 'dQw4w9WgXcQ',
        provider: 'youtube',
        videoTitle: 'Test Video',
        durationSeconds: 212,
        translationLanguage: 'vi',
        segments: [
          {
            index: 0,
            startSeconds: 1.0,
            endSeconds: 3.5,
            text: 'Never gonna give you up',
            translation: 'Không bao giờ từ bỏ bạn',
          },
        ],
      };

      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(cached),
      });

      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      });

      expect(result).toEqual(cached);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(mockVideoTranscriptModel.findOne).toHaveBeenCalledWith({
        provider: 'youtube',
        videoId: 'dQw4w9WgXcQ',
        language: 'en',
      });
    });

    it('should strip translations in response without modifying DB when cached and translationLanguage is null or "none"', async () => {
      const cached = {
        videoId: 'dQw4w9WgXcQ',
        provider: 'youtube',
        videoTitle: 'Test Video',
        durationSeconds: 212,
        translationLanguage: 'vi',
        segments: [
          {
            index: 0,
            startSeconds: 1.0,
            endSeconds: 3.5,
            text: 'Never gonna give you up',
            translation: 'Không bao giờ từ bỏ bạn',
          },
        ],
      };

      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(cached),
      });

      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);

      const resultNull = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        translationLanguage: null,
      });

      expect(resultNull.translationLanguage).toBeNull();
      expect(resultNull.segments[0].translation).toBeNull();
      expect(resultNull.segments[0].text).toBe('Never gonna give you up');
      expect(mockVideoTranscriptModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();

      const resultNone = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        translationLanguage: 'NONE',
      });

      expect(resultNone.translationLanguage).toBeNull();
      expect(resultNone.segments[0].translation).toBeNull();
      expect(mockVideoTranscriptModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should populate segments[].translation via tlang=vi by default when fetching via InnerTube', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const innerTubeResponse = {
        videoDetails: {
          title: 'InnerTube Video',
          lengthSeconds: '120',
        },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=itVideo1234&lang=en',
                languageCode: 'en',
                isTranslatable: true,
              },
            ],
          },
        },
      };

      const enXml = `
        <transcript>
          <text start="1.0" dur="2.0">Hello world</text>
          <text start="3.5" dur="2.5">Welcome back</text>
        </transcript>
      `;

      const viXml = `
        <transcript>
          <text start="1.0" dur="2.0">Xin chào thế giới</text>
          <text start="3.5" dur="2.5">Chào mừng trở lại</text>
        </transcript>
      `;

      const globalFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('youtubei/v1/player')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve(innerTubeResponse),
          });
        }
        if (url.includes('timedtext') && url.includes('tlang=vi')) {
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve(viXml),
          });
        }
        if (url.includes('timedtext')) {
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve(enXml),
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      vi.stubGlobal('fetch', globalFetch);

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=itVideo1234',
      });

      expect(result.translationLanguage).toBe('vi');
      expect(result.segments).toEqual([
        {
          index: 0,
          startSeconds: 1.0,
          endSeconds: 3.0,
          text: 'Hello world',
          translation: 'Xin chào thế giới',
        },
        {
          index: 1,
          startSeconds: 3.5,
          endSeconds: 6.0,
          text: 'Welcome back',
          translation: 'Chào mừng trở lại',
        },
      ]);
      expect(mockVideoTranscriptModel.findOneAndUpdate).toHaveBeenCalledWith(
        { provider: 'youtube', videoId: 'itVideo1234', language: 'en' },
        expect.objectContaining({
          translationLanguage: 'vi',
          segments: expect.arrayContaining([
            expect.objectContaining({ translation: 'Xin chào thế giới' }),
          ]),
        }),
        expect.any(Object),
      );
    });

    it('should skip translation fetch when translationLanguage is null or "none"', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const innerTubeResponse = {
        videoDetails: { title: 'No Translation Requested', lengthSeconds: '60' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=skipTrans12&lang=en',
                languageCode: 'en',
                isTranslatable: true,
              },
            ],
          },
        },
      };

      const fetchSpy = vi.fn().mockImplementation((url: string) => {
        if (url.includes('youtubei/v1/player')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve(innerTubeResponse),
          });
        }
        if (url.includes('tlang=')) {
          return Promise.reject(new Error('Should not request tlang when skipped'));
        }
        if (url.includes('timedtext')) {
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve('<transcript><text start="0.5" dur="2">Only English</text></transcript>'),
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      vi.stubGlobal('fetch', fetchSpy);

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://youtu.be/skipTrans12',
        translationLanguage: 'none',
      });

      expect(result.translationLanguage).toBeNull();
      expect(result.segments).toEqual([
        { index: 0, startSeconds: 0.5, endSeconds: 2.5, text: 'Only English', translation: null },
      ]);
      expect(fetchSpy).not.toHaveBeenCalledWith(expect.stringContaining('tlang='), expect.anything());
    });

    it('should skip translation fetch when translationLanguage is empty or whitespace string', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const innerTubeResponse = {
        videoDetails: { title: 'Empty Translation Param', lengthSeconds: '40' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=emptyLang12&lang=en',
                languageCode: 'en',
                isTranslatable: true,
              },
            ],
          },
        },
      };

      const fetchSpy = vi.fn().mockImplementation((url: string) => {
        if (url.includes('youtubei/v1/player')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve(innerTubeResponse),
          });
        }
        if (url.includes('tlang=')) {
          return Promise.reject(new Error('Should not request tlang for empty translationLanguage'));
        }
        if (url.includes('timedtext')) {
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve('<transcript><text start="0.5" dur="2">Hello</text></transcript>'),
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      vi.stubGlobal('fetch', fetchSpy);

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const emptyResult = await service.getTranscript({
        videoUrl: 'https://youtu.be/emptyLang12',
        translationLanguage: '',
      });
      expect(emptyResult.translationLanguage).toBeNull();
      expect(emptyResult.segments[0].translation).toBeNull();

      const whitespaceResult = await service.getTranscript({
        videoUrl: 'https://youtu.be/emptyLang12',
        translationLanguage: '   ',
      });
      expect(whitespaceResult.translationLanguage).toBeNull();
      expect(whitespaceResult.segments[0].translation).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalledWith(expect.stringContaining('tlang='), expect.anything());
    });

    it('should backfill legacy cached transcript missing translationLanguage and update DB', async () => {
      const legacyCached = {
        videoId: 'legacy12345',
        provider: 'youtube',
        videoTitle: 'Legacy Video',
        durationSeconds: 90,
        segments: [
          { index: 0, startSeconds: 1.0, endSeconds: 3.0, text: 'Good morning', translation: null },
          { index: 1, startSeconds: 3.5, endSeconds: 5.5, text: 'How are you?', translation: null },
        ],
      };

      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(legacyCached),
      });

      const innerTubeResponse = {
        videoDetails: { title: 'Legacy Video', lengthSeconds: '90' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=legacy12345&lang=en',
                languageCode: 'en',
                isTranslatable: true,
              },
            ],
          },
        },
      };

      const viJson3 = {
        events: [
          { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Chào buổi sáng' }] },
          { tStartMs: 3500, dDurationMs: 2000, segs: [{ utf8: 'Bạn khỏe không?' }] },
        ],
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string) => {
          if (url.includes('youtubei/v1/player')) {
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve(innerTubeResponse),
            });
          }
          if (url.includes('tlang=vi')) {
            return Promise.resolve({
              ok: true,
              text: () => Promise.resolve(JSON.stringify(viJson3)),
            });
          }
          return Promise.reject(new Error(`Unexpected URL: ${url}`));
        }),
      );

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue({ ...legacyCached, ...update }),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=legacy12345',
      });

      expect(result.translationLanguage).toBe('vi');
      expect(result.segments[0].translation).toBe('Chào buổi sáng');
      expect(result.segments[1].translation).toBe('Bạn khỏe không?');
      expect(mockVideoTranscriptModel.findOneAndUpdate).toHaveBeenCalledWith(
        { provider: 'youtube', videoId: 'legacy12345', language: 'en' },
        {
          translationLanguage: 'vi',
          segments: [
            { index: 0, startSeconds: 1.0, endSeconds: 3.0, text: 'Good morning', translation: 'Chào buổi sáng' },
            { index: 1, startSeconds: 3.5, endSeconds: 5.5, text: 'How are you?', translation: 'Bạn khỏe không?' },
          ],
        },
        { returnDocument: 'after' },
      );
    });

    it('should gracefully return existing segments when legacy cache backfill translation fetch fails', async () => {
      const legacyCached = {
        videoId: 'legacyFail1',
        provider: 'youtube',
        videoTitle: 'Legacy Fail Video',
        durationSeconds: 90,
        segments: [
          { index: 0, startSeconds: 1.0, endSeconds: 3.0, text: 'Hello', translation: null },
        ],
      };

      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(legacyCached),
      });

      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=legacyFail1',
      });

      expect(result.videoId).toBe('legacyFail1');
      expect(result.translationLanguage).toBeNull();
      expect(result.segments).toEqual([
        { index: 0, startSeconds: 1.0, endSeconds: 3.0, text: 'Hello', translation: null },
      ]);
      expect(mockVideoTranscriptModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should backfill cache via WebScrape fallback when cached translationLanguage is null and InnerTube fails', async () => {
      const cachedNoTranslation = {
        videoId: 'backfillWeb1',
        provider: 'youtube',
        videoTitle: 'Web Backfill Video',
        durationSeconds: 75,
        translationLanguage: null,
        segments: [
          { index: 0, startSeconds: 1.0, endSeconds: 3.0, text: 'Good evening', translation: null },
        ],
      };

      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(cachedNoTranslation),
      });

      const playerResponse = {
        videoDetails: { title: 'Web Backfill Video', lengthSeconds: '75' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=backfillWeb1&lang=en',
                languageCode: 'en',
                isTranslatable: true,
              },
            ],
          },
        },
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string) => {
          if (url.includes('youtubei/v1/player')) {
            return Promise.resolve({ ok: false, status: 503 });
          }
          if (url.includes('youtube.com/watch')) {
            return Promise.resolve({
              ok: true,
              text: () => Promise.resolve(`ytInitialPlayerResponse = ${JSON.stringify(playerResponse)};`),
            });
          }
          if (url.includes('tlang=vi')) {
            return Promise.resolve({
              ok: true,
              text: () => Promise.resolve('<transcript><p t="1000" d="2000">Chào buổi tối</p></transcript>'),
            });
          }
          return Promise.reject(new Error(`Unexpected URL: ${url}`));
        }),
      );

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue({ ...cachedNoTranslation, ...update }),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=backfillWeb1',
      });

      expect(result.translationLanguage).toBe('vi');
      expect(result.segments).toEqual([
        {
          index: 0,
          startSeconds: 1.0,
          endSeconds: 3.0,
          text: 'Good evening',
          translation: 'Chào buổi tối',
        },
      ]);
      expect(mockVideoTranscriptModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
    });

    it('should return cached transcript without re-fetching when translationLanguage is "vi" and translations exist', async () => {
      const cachedWithTranslations = {
        videoId: 'enCached123',
        provider: 'youtube',
        videoTitle: 'English Cached With Vi',
        durationSeconds: 50,
        translationLanguage: 'vi',
        segments: [
          {
            index: 0,
            startSeconds: 1.0,
            endSeconds: 3.0,
            text: 'Hello there',
            translation: 'Xin chào bạn',
          },
        ],
      };

      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(cachedWithTranslations),
      });

      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=enCached123',
      });

      expect(result.translationLanguage).toBe('vi');
      expect(result.segments[0].translation).toBe('Xin chào bạn');
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(mockVideoTranscriptModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should self-heal poisoned cached transcript (translationLanguage: "vi" with all-null translations) via Google Translate fallback', async () => {
      const poisonedCache = {
        videoId: 'poisoned123',
        provider: 'youtube',
        videoTitle: 'Poisoned Cache Video',
        durationSeconds: 60,
        translationLanguage: 'vi',
        segments: [
          { index: 0, startSeconds: 1.0, endSeconds: 3.0, text: 'What is your dream job?', translation: null },
          { index: 1, startSeconds: 3.5, endSeconds: 6.0, text: 'I want to be a teacher.', translation: null },
        ],
      };

      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(poisonedCache),
      });

      const innerTubeResponse = {
        videoDetails: { title: 'Poisoned Cache Video', lengthSeconds: '60' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=poisoned123&lang=en',
                languageCode: 'en',
                isTranslatable: true,
              },
            ],
          },
        },
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string) => {
          if (url.includes('youtubei/v1/player')) {
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve(innerTubeResponse),
            });
          }
          if (url.includes('tlang=vi')) {
            return Promise.resolve({ ok: false, status: 429, text: () => Promise.resolve('') });
          }
          if (url.includes('translate.googleapis.com/translate_a/single')) {
            return Promise.resolve({
              ok: true,
              json: () =>
                Promise.resolve([
                  [
                    ['Công việc mơ ước của bạn là gì?\n', 'What is your dream job?\n'],
                    ['Tôi muốn trở thành một giáo viên.', 'I want to be a teacher.'],
                  ],
                ]),
            });
          }
          return Promise.resolve({ ok: false, status: 404, text: () => Promise.resolve('') });
        }),
      );

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue({ ...poisonedCache, ...update }),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=poisoned123',
      });

      expect(result.translationLanguage).toBe('vi');
      expect(result.segments).toEqual([
        {
          index: 0,
          startSeconds: 1.0,
          endSeconds: 3.0,
          text: 'What is your dream job?',
          translation: 'Công việc mơ ước của bạn là gì?',
        },
        {
          index: 1,
          startSeconds: 3.5,
          endSeconds: 6.0,
          text: 'I want to be a teacher.',
          translation: 'Tôi muốn trở thành một giáo viên.',
        },
      ]);
      expect(mockVideoTranscriptModel.findOneAndUpdate).toHaveBeenCalledWith(
        { provider: 'youtube', videoId: 'poisoned123', language: 'en' },
        expect.objectContaining({
          translationLanguage: 'vi',
        }),
        { returnDocument: 'after' },
      );
    });

    it('should fall back to Google Translate when YouTube tlang=vi returns HTTP 429 and cache translationLanguage: "vi"', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const innerTubeResponse = {
        videoDetails: { title: "What's your dream job?", lengthSeconds: '180' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=YAsDeXcYyTg&lang=en',
                languageCode: 'en',
                isTranslatable: true,
              },
            ],
          },
        },
      };

      const fetchSpy = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (url.includes('youtubei/v1/player')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve(innerTubeResponse),
          });
        }
        if (url.includes('tlang=vi')) {
          return Promise.resolve({ ok: false, status: 429, text: () => Promise.resolve('') });
        }
        if (url.includes('timedtext')) {
          return Promise.resolve({
            ok: true,
            text: () =>
              Promise.resolve(
                '<transcript><text start="1" dur="2">Hello everyone</text><text start="3.5" dur="2.5">Welcome to BBC Learning English</text></transcript>',
              ),
          });
        }
        if (url === 'https://translate.googleapis.com/translate_a/single') {
          expect(init?.method).toBe('POST');
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve([
                [
                  ['Xin chào mọi người\n', 'Hello everyone\n'],
                  ['Chào mừng đến với BBC Learning English', 'Welcome to BBC Learning English'],
                ],
              ]),
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      vi.stubGlobal('fetch', fetchSpy);

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=YAsDeXcYyTg',
      });

      expect(result.translationLanguage).toBe('vi');
      expect(result.segments).toEqual([
        {
          index: 0,
          startSeconds: 1,
          endSeconds: 3,
          text: 'Hello everyone',
          translation: 'Xin chào mọi người',
        },
        {
          index: 1,
          startSeconds: 3.5,
          endSeconds: 6,
          text: 'Welcome to BBC Learning English',
          translation: 'Chào mừng đến với BBC Learning English',
        },
      ]);
      expect(mockVideoTranscriptModel.findOneAndUpdate).toHaveBeenCalledWith(
        { provider: 'youtube', videoId: 'YAsDeXcYyTg', language: 'en' },
        expect.objectContaining({ translationLanguage: 'vi' }),
        expect.any(Object),
      );
    });

    it('should split Google Translate chunks when batch line count mismatches without drifting cue alignment', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const innerTubeResponse = {
        videoDetails: { title: 'Line Mismatch Video', lengthSeconds: '90' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=mismatch123&lang=en',
                languageCode: 'en',
                isTranslatable: false,
              },
            ],
          },
        },
      };

      const fetchSpy = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (url.includes('youtubei/v1/player')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve(innerTubeResponse),
          });
        }
        if (url.includes('timedtext')) {
          return Promise.resolve({
            ok: true,
            text: () =>
              Promise.resolve(
                '<transcript><text start="1" dur="2">First line</text><text start="3" dur="2">Second line</text><text start="5" dur="2">Third line</text></transcript>',
              ),
          });
        }
        if (url === 'https://translate.googleapis.com/translate_a/single') {
          const params = new URLSearchParams(String(init?.body || ''));
          const q = params.get('q') || '';
          if (q.includes('\n')) {
            // Simulate Google Translate merging two lines into one line (2 lines instead of 3)
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve([[['Dòng một và hai\nDòng ba', q]]]),
            });
          }
          const map: Record<string, string> = {
            'First line': 'Dòng đầu tiên',
            'Second line': 'Dòng thứ hai',
            'Third line': 'Dòng thứ ba',
          };
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve([[[map[q] || '', q]]]),
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      vi.stubGlobal('fetch', fetchSpy);

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=mismatch123',
      });

      expect(result.translationLanguage).toBe('vi');
      expect(result.segments).toEqual([
        {
          index: 0,
          startSeconds: 1,
          endSeconds: 3,
          text: 'First line',
          translation: 'Dòng đầu tiên',
        },
        {
          index: 1,
          startSeconds: 3,
          endSeconds: 5,
          text: 'Second line',
          translation: 'Dòng thứ hai',
        },
        {
          index: 2,
          startSeconds: 5,
          endSeconds: 7,
          text: 'Third line',
          translation: 'Dòng thứ ba',
        },
      ]);
    });

    it('should persist translationLanguage: null (not "vi") when both YouTube tlang=vi and Google Translate fail', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const innerTubeResponse = {
        videoDetails: { title: 'English Only Video', lengthSeconds: '45' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=enOnly12345&lang=en',
                languageCode: 'en',
                isTranslatable: true,
              },
            ],
          },
        },
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string) => {
          if (url.includes('youtubei/v1/player')) {
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve(innerTubeResponse),
            });
          }
          if (url.includes('tlang=vi')) {
            return Promise.resolve({ ok: false, status: 429, text: () => Promise.resolve('') });
          }
          if (url.includes('translate.googleapis.com')) {
            return Promise.resolve({ ok: false, status: 503 });
          }
          if (url.includes('timedtext')) {
            return Promise.resolve({
              ok: true,
              text: () => Promise.resolve('<transcript><text start="1" dur="2">Keep going</text></transcript>'),
            });
          }
          return Promise.reject(new Error(`Unexpected URL: ${url}`));
        }),
      );

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=enOnly12345',
      });

      expect(result.translationLanguage).toBeNull();
      expect(result.segments).toEqual([
        { index: 0, startSeconds: 1, endSeconds: 3, text: 'Keep going', translation: null },
      ]);
      expect(mockVideoTranscriptModel.findOneAndUpdate).toHaveBeenCalledWith(
        { provider: 'youtube', videoId: 'enOnly12345', language: 'en' },
        expect.objectContaining({ translationLanguage: null }),
        expect.any(Object),
      );
    });

    it('should fallback to native translation track and align differing segment counts by time overlap', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const innerTubeResponse = {
        videoDetails: { title: 'Aligned Video', lengthSeconds: '100' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=alignVid123&lang=en',
                languageCode: 'en',
                isTranslatable: false,
              },
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=alignVid123&lang=vi',
                languageCode: 'vi',
              },
            ],
          },
        },
      };

      const enXml = `
        <transcript>
          <text start="1.0" dur="3.0">First long English sentence</text>
          <text start="4.5" dur="2.0">[Music]</text>
          <text start="7.0" dur="2.0">Part A</text>
          <text start="9.0" dur="2.0">Part B</text>
        </transcript>
      `;

      // Native Vietnamese track splits the first cue into two cues, omits [Music], and merges Part A + Part B
      const viXml = `
        <transcript>
          <text start="1.0" dur="1.5">Câu tiếng Anh</text>
          <text start="2.5" dur="1.5">dài đầu tiên</text>
          <text start="7.0" dur="4.0">Phần A và Phần B</text>
        </transcript>
      `;

      const fetchSpy = vi.fn().mockImplementation((url: string) => {
        if (url.includes('youtubei/v1/player')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve(innerTubeResponse),
          });
        }
        if (url.includes('lang=vi')) {
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve(viXml),
          });
        }
        if (url.includes('lang=en')) {
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve(enXml),
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      vi.stubGlobal('fetch', fetchSpy);

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=alignVid123',
      });

      expect(fetchSpy).not.toHaveBeenCalledWith(expect.stringContaining('tlang='), expect.anything());
      expect(result.segments).toEqual([
        {
          index: 0,
          startSeconds: 1.0,
          endSeconds: 4.0,
          text: 'First long English sentence',
          translation: 'Câu tiếng Anh dài đầu tiên',
        },
        {
          index: 1,
          startSeconds: 4.5,
          endSeconds: 6.5,
          text: '[Music]',
          translation: null,
        },
        {
          index: 2,
          startSeconds: 7.0,
          endSeconds: 9.0,
          text: 'Part A',
          translation: 'Phần A và Phần B',
        },
        {
          index: 3,
          startSeconds: 9.0,
          endSeconds: 11.0,
          text: 'Part B',
          translation: 'Phần A và Phần B',
        },
      ]);
    });

    it('should fetch, parse and cache YouTube subtitles via WebScrape fallback with translation', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const playerResponse = {
        videoDetails: {
          title: 'Rick Astley - Never Gonna Give You Up',
          lengthSeconds: '212',
        },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en',
                languageCode: 'en',
                name: { simpleText: 'English' },
              },
            ],
          },
        },
      };

      const htmlPage = `<html><head><script>var ytInitialPlayerResponse = ${JSON.stringify(playerResponse)};</script></head></html>`;

      const json3Subtitles = {
        events: [
          {
            tStartMs: 1200,
            dDurationMs: 2500,
            segs: [{ utf8: 'Never gonna ' }, { utf8: 'give you up' }],
          },
          {
            tStartMs: 4000,
            dDurationMs: 2000,
            segs: [{ utf8: 'Never gonna let you down' }],
          },
        ],
      };

      const viJson3Subtitles = {
        events: [
          {
            tStartMs: 1200,
            dDurationMs: 2500,
            segs: [{ utf8: 'Không bao giờ từ bỏ bạn' }],
          },
          {
            tStartMs: 4000,
            dDurationMs: 2000,
            segs: [{ utf8: 'Không bao giờ làm bạn thất vọng' }],
          },
        ],
      };

      const globalFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('youtube.com/watch')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            text: () => Promise.resolve(htmlPage),
          });
        }
        if (url.includes('timedtext') && url.includes('tlang=vi')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            text: () => Promise.resolve(JSON.stringify(viJson3Subtitles)),
          });
        }
        if (url.includes('timedtext')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            text: () => Promise.resolve(JSON.stringify(json3Subtitles)),
          });
        }
        return Promise.reject(new Error('Unknown URL'));
      });

      vi.stubGlobal('fetch', globalFetch);

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        language: 'en',
      });

      expect(result.videoId).toBe('dQw4w9WgXcQ');
      expect(result.videoTitle).toBe('Rick Astley - Never Gonna Give You Up');
      expect(result.translationLanguage).toBe('vi');
      expect(result.segments).toHaveLength(2);
      expect(result.segments[0].text).toBe('Never gonna give you up');
      expect(result.segments[0].translation).toBe('Không bao giờ từ bỏ bạn');
      expect(result.segments[1].translation).toBe('Không bao giờ làm bạn thất vọng');
      expect(mockVideoTranscriptModel.findOneAndUpdate).toHaveBeenCalled();
    });

    it('should fallback to XML subtitle parsing if JSON3 parse fails', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const playerResponse = {
        videoDetails: { title: 'XML Subtitles Video', lengthSeconds: '100' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=xmlVideo123',
                languageCode: 'en',
              },
            ],
          },
        },
      };

      const htmlPage = `ytInitialPlayerResponse = ${JSON.stringify(playerResponse)};`;
      const xmlSubtitles = `
        <transcript>
          <text start="1.5" dur="2.5">Learning English &amp; vocabulary</text>
          <text start="4.2" dur="3.0">Is very easy and fun</text>
        </transcript>
      `;

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string) => {
          if (url.includes('youtube.com/watch')) {
            return Promise.resolve({
              ok: true,
              text: () => Promise.resolve(htmlPage),
            });
          }
          if (url.includes('tlang=vi')) {
            return Promise.resolve({
              ok: true,
              text: () =>
                Promise.resolve(
                  '<transcript><text start="1.5" dur="2.5">Học tiếng Anh &amp; từ vựng</text><text start="4.2" dur="3.0">Rất dễ và vui</text></transcript>',
                ),
            });
          }
          if (url.includes('timedtext')) {
            return Promise.resolve({
              ok: true,
              text: () => Promise.resolve(xmlSubtitles),
            });
          }
          return Promise.reject(new Error('Unknown URL'));
        }),
      );

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://youtu.be/xmlVideo123',
      });

      expect(result.segments).toHaveLength(2);
      expect(result.segments[0].text).toBe('Learning English & vocabulary');
      expect(result.segments[0].translation).toBe('Học tiếng Anh & từ vựng');
      expect(result.segments[1].text).toBe('Is very easy and fun');
      expect(result.segments[1].translation).toBe('Rất dễ và vui');
    });

    it('should block unsafe or non-allowlisted caption track URLs from being fetched (SSRF protection)', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const unsafeUrls = [
        'http://169.254.169.254/latest/meta-data',
        'https://evil.example.com/sub',
        'https://user:pass@www.youtube.com/api/timedtext?lang=en',
        '/relative/timedtext?lang=en',
      ];

      for (const unsafeUrl of unsafeUrls) {
        const innerTubeResponse = {
          videoDetails: { title: 'Unsafe URL Video', lengthSeconds: '30' },
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: [
                {
                  baseUrl: unsafeUrl,
                  languageCode: 'en',
                  isTranslatable: true,
                },
              ],
            },
          },
        };

        const fetchSpy = vi.fn().mockImplementation((url: string) => {
          if (url.includes('youtubei/v1/player')) {
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve(innerTubeResponse),
            });
          }
          if (url.includes('youtube.com/watch')) {
            return Promise.resolve({ ok: false, status: 404 });
          }
          return Promise.reject(new Error(`Unsafe URL should never be fetched: ${url}`));
        });

        vi.stubGlobal('fetch', fetchSpy);

        await expect(
          service.getTranscript({ videoUrl: 'https://www.youtube.com/watch?v=ssrfTest123' }),
        ).rejects.toThrow(NotFoundException);

        const calledUrls = fetchSpy.mock.calls.map((call: unknown[]) => String(call[0]));
        expect(calledUrls.some((u) => u.includes('169.254.169.254') || u.includes('evil.example.com') || u.includes('user:pass') || u.startsWith('/relative'))).toBe(false);
      }

      // Also verify an unsafe native translation track is never fetched when primary track is valid
      const mixedResponse = {
        videoDetails: { title: 'Mixed Tracks Video', lengthSeconds: '30' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=ssrfMixed12&lang=en',
                languageCode: 'en',
                isTranslatable: false,
              },
              {
                baseUrl: 'https://evil.example.com/vi-sub',
                languageCode: 'vi',
              },
            ],
          },
        },
      };

      const mixedFetchSpy = vi.fn().mockImplementation((url: string) => {
        if (url.includes('youtubei/v1/player')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve(mixedResponse),
          });
        }
        if (url === 'https://www.youtube.com/api/timedtext?v=ssrfMixed12&lang=en') {
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve('<transcript><text start="1" dur="2">Hello</text></transcript>'),
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      vi.stubGlobal('fetch', mixedFetchSpy);
      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=ssrfMixed12',
      });

      expect(result.segments[0].translation).toBeNull();
      expect(mixedFetchSpy).not.toHaveBeenCalledWith(
        expect.stringContaining('evil.example.com'),
        expect.anything(),
      );
    });

    it('should treat translationLanguage equal to primary language as null and avoid storing redundant translationLanguage', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const innerTubeResponse = {
        videoDetails: { title: 'Same Language Video', lengthSeconds: '45' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=sameLang123&lang=en',
                languageCode: 'en',
                isTranslatable: true,
              },
            ],
          },
        },
      };

      const fetchSpy = vi.fn().mockImplementation((url: string) => {
        if (url.includes('youtubei/v1/player')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve(innerTubeResponse),
          });
        }
        if (url.includes('tlang=')) {
          return Promise.reject(new Error('Should not request tlang when translationLanguage === language'));
        }
        if (url.includes('timedtext')) {
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve('<transcript><text start="1" dur="2">Same language</text></transcript>'),
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      vi.stubGlobal('fetch', fetchSpy);
      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=sameLang123',
        language: 'en',
        translationLanguage: 'en',
      });

      expect(result.translationLanguage).toBeNull();
      expect(result.segments[0].translation).toBeNull();
      expect(mockVideoTranscriptModel.findOneAndUpdate).toHaveBeenCalledWith(
        { provider: 'youtube', videoId: 'sameLang123', language: 'en' },
        expect.objectContaining({ translationLanguage: null }),
        expect.any(Object),
      );
      expect(fetchSpy).not.toHaveBeenCalledWith(expect.stringContaining('tlang='), expect.anything());
    });

    it('should clamp overlapping ASR cue endSeconds and prevent translation bleed across adjacent cues', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const innerTubeResponse = {
        videoDetails: { title: 'Overlapping ASR Video', lengthSeconds: '120' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=asrOverlap1&lang=en',
                languageCode: 'en',
                isTranslatable: true,
              },
            ],
          },
        },
      };

      const enAsrJson3 = {
        events: [
          { tStartMs: 25000, dDurationMs: 3500, segs: [{ utf8: 'First phrase' }] },
          { tStartMs: 27000, dDurationMs: 3500, segs: [{ utf8: 'Second phrase' }] },
          { tStartMs: 28000, dDurationMs: 4000, segs: [{ utf8: 'Third phrase' }] },
          { tStartMs: 33000, dDurationMs: 2000, segs: [{ utf8: 'Fourth phrase' }] },
        ],
      };

      // Intentionally 3 overlapping translated cues (differing count to exercise overlap alignment)
      const viAsrJson3 = {
        events: [
          { tStartMs: 25000, dDurationMs: 4000, segs: [{ utf8: 'Cụm một' }] },
          { tStartMs: 27000, dDurationMs: 4000, segs: [{ utf8: 'Cụm hai' }] },
          { tStartMs: 28000, dDurationMs: 4500, segs: [{ utf8: 'Cụm ba' }] },
        ],
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string) => {
          if (url.includes('youtubei/v1/player')) {
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve(innerTubeResponse),
            });
          }
          if (url.includes('tlang=vi')) {
            return Promise.resolve({
              ok: true,
              text: () => Promise.resolve(JSON.stringify(viAsrJson3)),
            });
          }
          if (url.includes('timedtext')) {
            return Promise.resolve({
              ok: true,
              text: () => Promise.resolve(JSON.stringify(enAsrJson3)),
            });
          }
          return Promise.reject(new Error(`Unexpected URL: ${url}`));
        }),
      );

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=asrOverlap1',
      });

      expect(result.segments).toEqual([
        {
          index: 0,
          startSeconds: 25,
          endSeconds: 27,
          text: 'First phrase',
          translation: 'Cụm một',
        },
        {
          index: 1,
          startSeconds: 27,
          endSeconds: 28,
          text: 'Second phrase',
          translation: 'Cụm hai',
        },
        {
          index: 2,
          startSeconds: 28,
          endSeconds: 32,
          text: 'Third phrase',
          translation: 'Cụm ba',
        },
        {
          index: 3,
          startSeconds: 33,
          endSeconds: 35,
          text: 'Fourth phrase',
          translation: null,
        },
      ]);
    });

    it('should normalize overlapping timestamps on cached segments when reading from DB', async () => {
      const cachedWithOverlap = {
        videoId: 'cachedAsr12',
        provider: 'youtube',
        videoTitle: 'Cached ASR Video',
        durationSeconds: 60,
        translationLanguage: 'vi',
        segments: [
          {
            index: 0,
            startSeconds: 25.0,
            endSeconds: 28.5,
            text: 'First phrase',
            translation: 'Cụm một',
          },
          {
            index: 1,
            startSeconds: 27.0,
            endSeconds: 30.5,
            text: 'Second phrase',
            translation: 'Cụm hai',
          },
          {
            index: 2,
            startSeconds: 28.0,
            endSeconds: 32.0,
            text: 'Third phrase',
            translation: 'Cụm ba',
          },
        ],
      };

      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(cachedWithOverlap),
      });

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=cachedAsr12',
      });

      expect(result.segments).toEqual([
        {
          index: 0,
          startSeconds: 25,
          endSeconds: 27,
          text: 'First phrase',
          translation: 'Cụm một',
        },
        {
          index: 1,
          startSeconds: 27,
          endSeconds: 28,
          text: 'Second phrase',
          translation: 'Cụm hai',
        },
        {
          index: 2,
          startSeconds: 28,
          endSeconds: 32,
          text: 'Third phrase',
          translation: 'Cụm ba',
        },
      ]);

      const strippedResult = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=cachedAsr12',
        translationLanguage: null,
      });

      expect(strippedResult.segments[0].endSeconds).toBe(27);
      expect(strippedResult.segments[1].endSeconds).toBe(28);
      expect(strippedResult.segments[0].translation).toBeNull();
    });

    it('should sort unsorted cues, clamp equal-startSeconds clusters to next strictly greater start, and avoid rounding inversion', async () => {
      const cachedEdgeCases = {
        videoId: 'edgeTiming1',
        provider: 'youtube',
        videoTitle: 'Edge Timing Video',
        durationSeconds: 30,
        translationLanguage: 'vi',
        segments: [
          {
            index: 0,
            startSeconds: 11,
            endSeconds: 15,
            text: 'Later cue first in array',
            translation: 'Sau',
          },
          {
            index: 1,
            startSeconds: 10,
            endSeconds: 14,
            text: 'Cluster cue A',
            translation: 'Cụm A',
          },
          {
            index: 2,
            startSeconds: 10,
            endSeconds: 12,
            text: 'Cluster cue B',
            translation: 'Cụm B',
          },
          {
            index: 3,
            startSeconds: 10.123,
            endSeconds: 10.5,
            text: 'Rounding boundary A',
            translation: 'Làm tròn A',
          },
          {
            index: 4,
            startSeconds: 10.124,
            endSeconds: 10.9,
            text: 'Rounding boundary B',
            translation: 'Làm tròn B',
          },
        ],
      };

      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(cachedEdgeCases),
      });

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=edgeTiming1',
      });

      expect(result.segments).toEqual([
        {
          index: 0,
          startSeconds: 10,
          endSeconds: 10.12,
          text: 'Cluster cue A',
          translation: 'Cụm A',
        },
        {
          index: 1,
          startSeconds: 10,
          endSeconds: 10.12,
          text: 'Cluster cue B',
          translation: 'Cụm B',
        },
        {
          index: 2,
          startSeconds: 10.123,
          endSeconds: 10.123,
          text: 'Rounding boundary A',
          translation: 'Làm tròn A',
        },
        {
          index: 3,
          startSeconds: 10.124,
          endSeconds: 10.9,
          text: 'Rounding boundary B',
          translation: 'Làm tròn B',
        },
        {
          index: 4,
          startSeconds: 11,
          endSeconds: 15,
          text: 'Later cue first in array',
          translation: 'Sau',
        },
      ]);

      // Also test isolated equal-startSeconds cluster (10..14, 10..12, 11..15)
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          ...cachedEdgeCases,
          segments: [
            { index: 0, startSeconds: 10, endSeconds: 14, text: 'A', translation: 'A-vi' },
            { index: 1, startSeconds: 10, endSeconds: 12, text: 'B', translation: 'B-vi' },
            { index: 2, startSeconds: 11, endSeconds: 15, text: 'C', translation: 'C-vi' },
          ],
        }),
      });

      const clusterResult = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=edgeTiming1',
      });

      expect(clusterResult.segments).toEqual([
        { index: 0, startSeconds: 10, endSeconds: 11, text: 'A', translation: 'A-vi' },
        { index: 1, startSeconds: 10, endSeconds: 11, text: 'B', translation: 'B-vi' },
        { index: 2, startSeconds: 11, endSeconds: 15, text: 'C', translation: 'C-vi' },
      ]);
    });

    it('should stop Google Translate batches early on HTTP 429 without hammering further rounds', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      // 300 cues -> 5 batches of 60 -> Round 1 (batches 0..3) + Round 2 (batch 4)
      const events = Array.from({ length: 300 }, (_, i) => ({
        tStartMs: i * 1000,
        dDurationMs: 900,
        segs: [{ utf8: `Line ${i}` }],
      }));

      const innerTubeResponse = {
        videoDetails: { title: 'Long Video 429', lengthSeconds: '300' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=gtx429Test1&lang=en',
                languageCode: 'en',
                isTranslatable: false,
              },
            ],
          },
        },
      };

      let googleCallCount = 0;
      const fetchSpy = vi.fn().mockImplementation((url: string) => {
        if (url.includes('youtubei/v1/player')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve(innerTubeResponse),
          });
        }
        if (url.includes('timedtext')) {
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve(JSON.stringify({ events })),
          });
        }
        if (url === 'https://translate.googleapis.com/translate_a/single') {
          googleCallCount++;
          return Promise.resolve({ ok: false, status: 429 });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      vi.stubGlobal('fetch', fetchSpy);
      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=gtx429Test1',
      });

      // Only round 1 (concurrency=4) should run; batch 5 (round 2) must not be called
      expect(googleCallCount).toBe(4);
      expect(result.translationLanguage).toBeNull();
      expect(result.segments).toHaveLength(300);
    });

    it('should stop Google Translate rounds when cumulative time budget is exceeded while preserving leading translations', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      // 300 cues -> 5 batches of 60 -> Round 1 translates cues 0..239, Round 2 (240..299) skipped on budget
      const events = Array.from({ length: 300 }, (_, i) => ({
        tStartMs: i * 1000,
        dDurationMs: 900,
        segs: [{ utf8: `Line ${i}` }],
      }));

      const innerTubeResponse = {
        videoDetails: { title: 'Course Video Budget', lengthSeconds: '300' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=gtxBudget12&lang=en',
                languageCode: 'en',
                isTranslatable: false,
              },
            ],
          },
        },
      };

      let googleCallCount = 0;
      const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => {
        // After round 1 completes (4 Google calls), simulate > 8000ms elapsed
        return googleCallCount >= 4 ? 10000 : 1000;
      });

      const fetchSpy = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (url.includes('youtubei/v1/player')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve(innerTubeResponse),
          });
        }
        if (url.includes('timedtext')) {
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve(JSON.stringify({ events })),
          });
        }
        if (url === 'https://translate.googleapis.com/translate_a/single') {
          googleCallCount++;
          const params = new URLSearchParams(String(init?.body || ''));
          const q = params.get('q') || '';
          const translated = q
            .split('\n')
            .map((line) => `VI:${line}`)
            .join('\n');
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve([[[translated, q]]]),
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      vi.stubGlobal('fetch', fetchSpy);
      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=gtxBudget12',
      });

      nowSpy.mockRestore();

      expect(googleCallCount).toBe(4);
      expect(result.translationLanguage).toBe('vi');
      expect(result.segments[0].translation).toBe('VI:Line 0');
      expect(result.segments[239].translation).toBe('VI:Line 239');
      expect(result.segments[240].translation).toBeNull();
      expect(result.segments[299].translation).toBeNull();
    });

    it('should safely parse ytInitialPlayerResponse containing "};" inside string properties', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const playerResponse = {
        videoDetails: {
          title: 'Brace Escape Video',
          lengthSeconds: '60',
          shortDescription: 'Code snippet: if (ok) { return 1; }; and escaped "\\"};" end',
        },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                baseUrl: 'https://www.youtube.com/api/timedtext?v=braceSafe12&lang=en',
                languageCode: 'en',
                isTranslatable: true,
              },
            ],
          },
        },
      };

      const htmlPage = `<html><script>var ytInitialPlayerResponse = ${JSON.stringify(playerResponse)}; var other = { a: 1 };</script></html>`;

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string) => {
          if (url.includes('youtubei/v1/player')) {
            return Promise.resolve({ ok: false, status: 500 });
          }
          if (url.includes('youtube.com/watch')) {
            return Promise.resolve({
              ok: true,
              text: () => Promise.resolve(htmlPage),
            });
          }
          if (url.includes('tlang=vi')) {
            return Promise.resolve({
              ok: true,
              text: () => Promise.resolve('<transcript><text start="1" dur="2">Xin chào</text></transcript>'),
            });
          }
          if (url.includes('timedtext')) {
            return Promise.resolve({
              ok: true,
              text: () => Promise.resolve('<transcript><text start="1" dur="2">Hello</text></transcript>'),
            });
          }
          return Promise.reject(new Error(`Unexpected URL: ${url}`));
        }),
      );

      mockVideoTranscriptModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: Record<string, unknown>) => ({
          lean: vi.fn().mockResolvedValue(update),
        }),
      );

      const result = await service.getTranscript({
        videoUrl: 'https://www.youtube.com/watch?v=braceSafe12',
      });

      expect(result.videoTitle).toBe('Brace Escape Video');
      expect(result.segments).toEqual([
        { index: 0, startSeconds: 1, endSeconds: 3, text: 'Hello', translation: 'Xin chào' },
      ]);
    });

    it('should throw NotFoundException if video has no captions', async () => {
      mockVideoTranscriptModel.findOne.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      const playerResponse = {
        videoDetails: { title: 'No Captions Video', lengthSeconds: '50' },
        captions: null,
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          text: () => Promise.resolve(`ytInitialPlayerResponse = ${JSON.stringify(playerResponse)};`),
        }),
      );

      await expect(
        service.getTranscript({ videoUrl: 'https://youtu.be/noCaption12' }),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
