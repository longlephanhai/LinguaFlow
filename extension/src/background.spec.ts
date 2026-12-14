import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type MessageListener = (
  message: { action: string; payload?: any },
  sender: unknown,
  sendResponse: (response: any) => void,
) => boolean | void;

describe('Extension Background Service Worker', () => {
  let listener: MessageListener;
  let storageState: Record<string, any>;
  let mockFetch: ReturnType<typeof vi.fn>;
  let originalChrome: unknown;
  let originalFetch: unknown;

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();

    originalChrome = (globalThis as any).chrome;
    originalFetch = (globalThis as any).fetch;

    storageState = {
      accessToken: 'access-123',
      refreshToken: 'refresh-456',
      user: { id: 'u1', email: 'learner@example.com', displayName: 'Learner' },
    };

    (globalThis as any).chrome = {
      storage: {
        local: {
          get: vi.fn((keys: string[], cb: (res: Record<string, any>) => void) => {
            const out: Record<string, any> = {};
            for (const key of keys) {
              if (storageState[key] !== undefined) {
                out[key] = storageState[key];
              }
            }
            cb(out);
          }),
          set: vi.fn(async (items: Record<string, any>) => {
            Object.assign(storageState, items);
          }),
          remove: vi.fn(async (keys: string[]) => {
            for (const key of keys) {
              delete storageState[key];
            }
          }),
        },
      },
      runtime: {
        onMessage: {
          addListener: vi.fn((fn: MessageListener) => {
            listener = fn;
          }),
        },
      },
    };

    mockFetch = vi.fn();
    (globalThis as any).fetch = mockFetch;

    await import('./background.js');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    (globalThis as any).chrome = originalChrome;
    (globalThis as any).fetch = originalFetch;
  });

  function sendMessage(action: string, payload?: any): Promise<any> {
    return new Promise((resolve) => {
      const keepChannelOpen = listener({ action, payload }, {}, resolve);
      if (keepChannelOpen === false) {
        resolve('SYNC_FALSE');
      }
    });
  }

  it('should return false synchronously for unknown actions', () => {
    const sendResponse = vi.fn();
    const result = listener({ action: 'UNKNOWN_ACTION' }, {}, sendResponse);
    expect(result).toBe(false);
    expect(sendResponse).not.toHaveBeenCalled();
  });

  it('should return auth status from chrome.storage.local', async () => {
    const authed = await sendMessage('GET_AUTH_STATUS');
    expect(authed).toEqual({
      isAuthenticated: true,
      user: { id: 'u1', email: 'learner@example.com', displayName: 'Learner' },
    });

    storageState = {};
    const unauthed = await sendMessage('GET_AUTH_STATUS');
    expect(unauthed).toEqual({
      isAuthenticated: false,
      user: null,
    });
  });

  it('should forward FETCH_VIDEO_TRANSCRIPT and refresh access token once on 401', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ success: false, error: { code: 'UNAUTHORIZED', message: 'Expired' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { accessToken: 'new-access-789' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
            videoId: 'dQw4w9WgXcQ',
            segments: [{ index: 0, startSeconds: 0, endSeconds: 2, text: 'Hello' }],
          },
        }),
      });

    const res = await sendMessage('FETCH_VIDEO_TRANSCRIPT', {
      videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      language: 'en',
    });

    expect(res.success).toBe(true);
    expect(res.data.videoId).toBe('dQw4w9WgXcQ');
    expect(storageState.accessToken).toBe('new-access-789');
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(mockFetch.mock.calls[1][0]).toBe('http://localhost:3000/auth/refresh');
  });

  it('should return UNAUTHORIZED for FETCH_VIDEO_TRANSCRIPT when no access token exists', async () => {
    storageState = {};
    const res = await sendMessage('FETCH_VIDEO_TRANSCRIPT', {
      videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });

    expect(res).toEqual({
      success: false,
      error: 'UNAUTHORIZED',
      code: 'UNAUTHORIZED',
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('should post RECORD_DICTATION_SESSION payload and unwrap success data', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({
        success: true,
        data: { sessionId: 'sess-1', accuracyScore: 90 },
      }),
    });

    const res = await sendMessage('RECORD_DICTATION_SESSION', {
      videoId: 'vid-1',
      completedSegments: 9,
      totalSegments: 10,
      accuracyScore: 90,
      timeSpentSeconds: 45,
      mistakesCount: 1,
    });

    expect(res).toEqual({
      ok: true,
      data: { sessionId: 'sess-1', accuracyScore: 90 },
    });
    expect(mockFetch).toHaveBeenCalledWith(
      'http://localhost:3000/dictation/sessions',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          videoId: 'vid-1',
          completedSegments: 9,
          totalSegments: 10,
          accuracyScore: 90,
          timeSpentSeconds: 45,
          mistakesCount: 1,
        }),
      }),
    );
  });

  it('should return friendly UNAUTHORIZED error for RECORD_DICTATION_SESSION without token', async () => {
    storageState = {};
    const res = await sendMessage('RECORD_DICTATION_SESSION', { videoId: 'vid-1' });

    expect(res).toEqual({
      ok: false,
      error: 'Log in via LinguaFlow extension popup to continue.',
      code: 'UNAUTHORIZED',
    });
  });

  it('should forward SHADOWING_EVALUATE with numeric segmentIndex and omit non-numeric segmentIndex', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          success: true,
          data: { overallScore: 92, transcribedText: 'Hello world', wordsEvaluation: [], generalTips: 'Good' },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          success: true,
          data: { overallScore: 88, transcribedText: 'Hello', wordsEvaluation: [], generalTips: 'Ok' },
        }),
      });

    const resWithIndex = await sendMessage('SHADOWING_EVALUATE', {
      targetText: 'Hello world',
      userAudioBase64: 'data:audio/webm;base64,AAAA',
      userTranscript: '',
      videoId: 'vid-1',
      segmentIndex: 3,
    });

    expect(resWithIndex.ok).toBe(true);
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({
      targetText: 'Hello world',
      userAudioBase64: 'data:audio/webm;base64,AAAA',
      userTranscript: '',
      videoId: 'vid-1',
      segmentIndex: 3,
    });

    const resWithoutIndex = await sendMessage('SHADOWING_EVALUATE', {
      targetText: 'Hello',
      userAudioBase64: 'data:audio/webm;base64,BBBB',
      segmentIndex: 'invalid',
    });

    expect(resWithoutIndex.ok).toBe(true);
    expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({
      targetText: 'Hello',
      userAudioBase64: 'data:audio/webm;base64,BBBB',
    });
  });

  it('should return NETWORK_ERROR when SHADOWING_EVALUATE fetch throws', async () => {
    mockFetch.mockRejectedValueOnce(new Error('Failed to fetch'));

    const res = await sendMessage('SHADOWING_EVALUATE', {
      targetText: 'Hello world',
      userAudioBase64: 'data:audio/webm;base64,AAAA',
    });

    expect(res).toEqual({
      ok: false,
      error: 'Failed to fetch',
      code: 'NETWORK_ERROR',
    });
  });

  it('should pass a 20s AbortSignal timeout to FETCH_VIDEO_TRANSCRIPT and return NETWORK_ERROR on timeout/abort', async () => {
    const fakeSignal = { aborted: false } as AbortSignal;
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(fakeSignal);

    const timeoutErr = new DOMException('The operation timed out.', 'TimeoutError');
    mockFetch.mockRejectedValueOnce(timeoutErr);

    const res1 = await sendMessage('FETCH_VIDEO_TRANSCRIPT', {
      videoUrl: 'https://www.youtube.com/watch?v=longVideo123',
      language: 'en',
      translationLanguage: 'vi',
    });

    expect(timeoutSpy).toHaveBeenCalledWith(20000);
    expect(mockFetch).toHaveBeenCalledWith(
      'http://localhost:3000/video/transcript',
      expect.objectContaining({
        method: 'POST',
        signal: fakeSignal,
      }),
    );
    expect(res1).toEqual({
      success: false,
      error: 'Transcript request timed out',
      code: 'NETWORK_ERROR',
    });

    const abortErr = new DOMException('The operation was aborted.', 'AbortError');
    mockFetch.mockRejectedValueOnce(abortErr);

    const res2 = await sendMessage('FETCH_VIDEO_TRANSCRIPT', {
      videoUrl: 'https://www.youtube.com/watch?v=longVideo456',
      language: 'en',
      translationLanguage: 'vi',
    });

    expect(res2).toEqual({
      success: false,
      error: 'Transcript request timed out',
      code: 'NETWORK_ERROR',
    });
  });

  it('should forward timeout signal to /auth/refresh and map aborted res.json() body reads to NETWORK_ERROR', async () => {
    const fakeSignal: { aborted: boolean; reason?: unknown } = { aborted: false };
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(fakeSignal as AbortSignal);

    // 1. Verify signal is forwarded to /auth/refresh on 401
    mockFetch
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ success: false, error: { code: 'UNAUTHORIZED' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { accessToken: 'new-token' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => {
          fakeSignal.aborted = true;
          fakeSignal.reason = new DOMException('Timed out while reading body', 'TimeoutError');
          throw new Error('Body stream aborted');
        },
      });

    const res = await sendMessage('FETCH_VIDEO_TRANSCRIPT', {
      videoUrl: 'https://www.youtube.com/watch?v=streamAbort',
      language: 'en',
      translationLanguage: 'vi',
    });

    expect(mockFetch.mock.calls[1][0]).toBe('http://localhost:3000/auth/refresh');
    expect(mockFetch.mock.calls[1][1]).toEqual(
      expect.objectContaining({
        signal: fakeSignal,
      }),
    );
    expect(res).toEqual({
      success: false,
      error: 'Transcript request timed out',
      code: 'NETWORK_ERROR',
    });
  });

  it('should use VITE_API_URL without trailing slashes when configured', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_API_URL', 'https://linguaflow-api.onrender.com///');
    await import('./background.js');

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({
        success: true,
        data: { sessionId: 'sess-prod', accuracyScore: 100 },
      }),
    });

    const res = await sendMessage('RECORD_DICTATION_SESSION', { videoId: 'vid-prod' });

    expect(res).toEqual({
      ok: true,
      data: { sessionId: 'sess-prod', accuracyScore: 100 },
    });
    expect(mockFetch).toHaveBeenCalledWith(
      'https://linguaflow-api.onrender.com/dictation/sessions',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
