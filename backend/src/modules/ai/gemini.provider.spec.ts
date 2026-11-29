import { HttpException, HttpStatus } from '@nestjs/common';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GeminiProvider } from './gemini.provider.js';

const mockGenerateContent = vi.fn();

vi.mock('@google/genai', () => {
  return {
    GoogleGenAI: class MockGoogleGenAI {
      models = {
        generateContent: mockGenerateContent,
      };
    },
  };
});

describe('GeminiProvider.evaluateSpeech', () => {
  const createConfigService = (apiKey: string | null = 'test-api-key') =>
    ({
      get: vi.fn((key: string) => {
        if (key === 'GEMINI_API_KEY') return apiKey ?? undefined;
        if (key === 'GEMINI_MODEL') return 'gemini-flash-lite-latest';
        return undefined;
      }),
    }) as any;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('passes multimodal inlineData when userAudioBase64 is a data URL with codec params', async () => {
    const provider = new GeminiProvider(createConfigService());
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        overallScore: 91,
        transcribedText: 'The startup needs to scale its infrastructure.',
        wordsEvaluation: [
          { word: 'The', status: 'correct', phonemeFeedback: null },
          { word: 'startup', status: 'correct', phonemeFeedback: null },
        ],
        generalTips: 'Strong pacing and clear consonants.',
      }),
    });

    const result = await provider.evaluateSpeech(
      'The startup needs to scale its infrastructure.',
      '',
      'data:audio/webm;codecs=opus;base64,GkXfo59ChoEB',
    );

    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const callArg = mockGenerateContent.mock.calls[0][0];
    expect(Array.isArray(callArg.contents)).toBe(true);
    expect(callArg.contents).toHaveLength(2);
    expect(callArg.contents[0].text).toContain('Target reference sentence: "The startup needs to scale its infrastructure."');
    expect(callArg.contents[0].text).toContain('transcribe and evaluate directly from the attached student audio recording');
    expect(callArg.contents[0].text).not.toContain('(no audio or silent)');
    expect(callArg.contents[1]).toEqual({
      inlineData: {
        mimeType: 'audio/webm',
        data: 'GkXfo59ChoEB',
      },
    });

    expect(result).toEqual({
      overallScore: 91,
      transcribedText: 'The startup needs to scale its infrastructure.',
      wordsEvaluation: [
        { word: 'The', status: 'correct', phonemeFeedback: null },
        { word: 'startup', status: 'correct', phonemeFeedback: null },
      ],
      generalTips: 'Strong pacing and clear consonants.',
    });
  });

  it('preserves non-webm mimeType from data URLs', async () => {
    const provider = new GeminiProvider(createConfigService());
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        overallScore: 84,
        transcribedText: 'Hello world',
        wordsEvaluation: [
          { word: 'Hello', status: 'correct', phonemeFeedback: null },
          { word: 'world', status: 'minor_error', phonemeFeedback: 'Soft final /d/' },
        ],
        generalTips: 'Enunciate final consonants.',
      }),
    });

    await provider.evaluateSpeech('Hello world', 'Hello world', 'data:audio/mp4;base64,AAAA1234');

    const callArg = mockGenerateContent.mock.calls[0][0];
    expect(callArg.contents[1]).toEqual({
      inlineData: {
        mimeType: 'audio/mp4',
        data: 'AAAA1234',
      },
    });
    expect(callArg.contents[0].text).toContain('also listen to and evaluate the attached student audio recording directly');
  });

  it('defaults non-audio mimeType to audio/webm in data URLs', async () => {
    const provider = new GeminiProvider(createConfigService());
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        overallScore: 80,
        transcribedText: 'Hello world',
        wordsEvaluation: [{ word: 'Hello', status: 'correct', phonemeFeedback: null }],
        generalTips: 'Nice try.',
      }),
    });

    await provider.evaluateSpeech('Hello world', '', 'data:text/html;base64,SGVsbG8=');

    const callArg = mockGenerateContent.mock.calls[0][0];
    expect(callArg.contents[1]).toEqual({
      inlineData: {
        mimeType: 'audio/webm',
        data: 'SGVsbG8=',
      },
    });
  });

  it('defaults mimeType to audio/webm when userAudioBase64 is raw base64', async () => {
    const provider = new GeminiProvider(createConfigService());
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        overallScore: 80,
        transcribedText: 'Hello world',
        wordsEvaluation: [{ word: 'Hello', status: 'correct', phonemeFeedback: null }],
        generalTips: 'Nice try.',
      }),
    });

    await provider.evaluateSpeech('Hello world', '', 'SGVsbG8=');

    const callArg = mockGenerateContent.mock.calls[0][0];
    expect(callArg.contents[1]).toEqual({
      inlineData: {
        mimeType: 'audio/webm',
        data: 'SGVsbG8=',
      },
    });
  });

  it('sends text-only prompt string when userAudioBase64 is absent or empty', async () => {
    const provider = new GeminiProvider(createConfigService());
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        overallScore: 100,
        transcribedText: 'Hello world',
        wordsEvaluation: [
          { word: 'Hello', status: 'correct', phonemeFeedback: null },
          { word: 'world', status: 'correct', phonemeFeedback: null },
        ],
        generalTips: 'Perfect!',
      }),
    });

    await provider.evaluateSpeech('Hello world', 'Hello world', '   ');

    const callArg = mockGenerateContent.mock.calls[0][0];
    expect(typeof callArg.contents).toBe('string');
    expect(callArg.contents).toContain('Student transcribed speech: "Hello world"');
  });

  it('falls back to algorithmic evaluation when all models fail or return invalid output without logging raw audio/text', async () => {
    const provider = new GeminiProvider(createConfigService());
    const warnSpy = vi.spyOn((provider as any).logger, 'warn').mockImplementation(() => {});
    mockGenerateContent.mockRejectedValue(new Error('Model overloaded'));

    const rawAudio = 'data:audio/webm;codecs=opus;base64,SECRET_AUDIO_PAYLOAD';
    const result = await provider.evaluateSpeech('Hello world', 'Hello', rawAudio);

    expect(mockGenerateContent).toHaveBeenCalledTimes(5);
    expect(result.overallScore).toBe(50);
    expect(result.transcribedText).toBe('Hello');
    expect(result.wordsEvaluation).toEqual([
      { word: 'Hello', status: 'correct', phonemeFeedback: null },
      { word: 'world', status: 'omitted', phonemeFeedback: 'Word was omitted' },
    ]);

    const loggedText = warnSpy.mock.calls.map((c) => String(c[0])).join(' ');
    expect(loggedText).not.toContain('SECRET_AUDIO_PAYLOAD');
    expect(loggedText).not.toContain('Hello world');
  });

  it('falls back when Gemini returns empty wordsEvaluation', async () => {
    const provider = new GeminiProvider(createConfigService());
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        overallScore: 70,
        transcribedText: 'Hello world',
        wordsEvaluation: [],
        generalTips: 'Keep practicing.',
      }),
    });

    const result = await provider.evaluateSpeech('Hello world', 'Hello world', 'SGVsbG8=');

    expect(result.overallScore).toBe(100);
    expect(result.wordsEvaluation).toHaveLength(2);
  });

  it('uses algorithmic fallback when Gemini API key is not configured and transcript is provided', async () => {
    const provider = new GeminiProvider(createConfigService(null));

    const result = await provider.evaluateSpeech(
      'Scale the system',
      'Scale the system',
      'data:audio/webm;base64,SGVsbG8=',
    );

    expect(mockGenerateContent).not.toHaveBeenCalled();
    expect(result.overallScore).toBe(100);
    expect(result.wordsEvaluation).toHaveLength(3);
  });

  it('throws AI_PROVIDER_ERROR for audio-only evaluation when Gemini API key is not configured', async () => {
    const provider = new GeminiProvider(createConfigService(null));

    await expect(
      provider.evaluateSpeech('Scale the system', '', 'data:audio/webm;base64,SGVsbG8='),
    ).rejects.toMatchObject({
      status: HttpStatus.BAD_GATEWAY,
      response: {
        success: false,
        error: {
          code: 'AI_PROVIDER_ERROR',
        },
      },
    });
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('throws AI_PROVIDER_ERROR for audio-only evaluation when all models fail without logging raw audio/text', async () => {
    const provider = new GeminiProvider(createConfigService());
    const warnSpy = vi.spyOn((provider as any).logger, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn((provider as any).logger, 'error').mockImplementation(() => {});
    mockGenerateContent.mockRejectedValue(new Error('Upstream unavailable'));

    const rawAudio = 'data:audio/webm;codecs=opus;base64,SECRET_AUDIO_PAYLOAD';

    try {
      await provider.evaluateSpeech('Scale the system', '', rawAudio);
      expect.unreachable('Expected AI_PROVIDER_ERROR');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(HttpStatus.BAD_GATEWAY);
      expect((err as HttpException).getResponse()).toMatchObject({
        success: false,
        error: {
          code: 'AI_PROVIDER_ERROR',
          message: 'Upstream unavailable',
        },
      });
    }

    const loggedText = [...warnSpy.mock.calls, ...errorSpy.mock.calls]
      .map((c) => String(c[0]))
      .join(' ');
    expect(loggedText).not.toContain('SECRET_AUDIO_PAYLOAD');
    expect(loggedText).not.toContain('Scale the system');
  });

  it('throws AI_PROVIDER_ERROR for audio-only evaluation when Gemini returns empty wordsEvaluation', async () => {
    const provider = new GeminiProvider(createConfigService());
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        overallScore: 0,
        transcribedText: '',
        wordsEvaluation: [],
        generalTips: '',
      }),
    });

    await expect(
      provider.evaluateSpeech('Scale the system', '', 'data:audio/webm;base64,SGVsbG8='),
    ).rejects.toMatchObject({
      status: HttpStatus.BAD_GATEWAY,
      response: {
        success: false,
        error: {
          code: 'AI_PROVIDER_ERROR',
        },
      },
    });
    expect(mockGenerateContent).toHaveBeenCalledTimes(5);
  });
});

describe('GeminiProvider Phase 3 timeouts & regex escaping', () => {
  const createConfigService = (apiKey: string | null = 'test-api-key') =>
    ({
      get: vi.fn((key: string) => {
        if (key === 'GEMINI_API_KEY') return apiKey ?? undefined;
        if (key === 'GEMINI_MODEL') return 'gemini-flash-lite-latest';
        return undefined;
      }),
    }) as any;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('escapes regex metacharacters and skips empty lemmas in scenarioTurn AI path', async () => {
    const provider = new GeminiProvider(createConfigService());
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        assistantText: 'Nice!',
        vietnameseTranslation: 'Tuyệt!',
        detectedTargetWords: [],
        phrasingFeedback: null,
        quickReplies: ['Thanks!'],
      }),
    });

    const result = await provider.scenarioTurn({
      scenarioPreset: 'casual_chat',
      topic: 'Coding',
      targetVocabulary: [
        { id: '1', lemma: 'c++', meaning: 'a programming language' },
        { id: '2', lemma: '(up)', meaning: 'upward' },
        { id: '3', lemma: '   ', meaning: 'empty' },
      ],
      usedVocabulary: [],
      history: [],
      userTranscript: 'I write c++ and look (up) documentation.',
    });

    expect(result.assistantText).toBe('Nice!');
    expect(result.detectedTargetWords).toEqual(['c++', '(up)']);
  });

  it('escapes regex metacharacters and skips empty lemmas in scenarioTurn fallback path', async () => {
    const provider = new GeminiProvider(createConfigService(null));

    const result = await provider.scenarioTurn({
      scenarioPreset: 'casual_chat',
      topic: 'Coding',
      targetVocabulary: [
        { id: '1', lemma: 'c++', meaning: 'a programming language' },
        { id: '2', lemma: '(up)', meaning: 'upward' },
        { id: '3', lemma: '', meaning: 'empty' },
      ],
      usedVocabulary: [],
      history: [],
      userTranscript: 'I write c++ and look (up) documentation.',
    });

    expect(mockGenerateContent).not.toHaveBeenCalled();
    expect(result.detectedTargetWords).toEqual(['c++', '(up)']);
  });

  it('falls back gracefully when Phase 3 Gemini calls exceed the 8000ms timeout', async () => {
    vi.useFakeTimers();
    const provider = new GeminiProvider(createConfigService());
    vi.spyOn((provider as any).logger, 'warn').mockImplementation(() => {});
    mockGenerateContent.mockImplementation(() => new Promise(() => {}));

    const extractPromise = provider.extractVocabularyFromText(
      'Ubiquitous computing transforms everyday architecture seamlessly across industries.',
      3,
    );
    await vi.advanceTimersByTimeAsync(8000);
    const extracted = await extractPromise;
    expect(extracted.length).toBeGreaterThan(0);

    const greetingPromise = provider.generateScenarioGreeting('coffee_shop', 'Cafe', [], 'a1_a2');
    await vi.advanceTimersByTimeAsync(8000);
    const greeting = await greetingPromise;
    expect(greeting.greeting).toContain('coffee shop');

    const turnPromise = provider.scenarioTurn({
      scenarioPreset: 'coffee_shop',
      topic: 'Cafe',
      targetVocabulary: [{ id: '1', lemma: 'decaf', meaning: 'no caffeine' }],
      usedVocabulary: [],
      history: [],
      userTranscript: 'I want decaf please.',
    });
    await vi.advanceTimersByTimeAsync(8000);
    const turn = await turnPromise;
    expect(turn.detectedTargetWords).toEqual(['decaf']);
    expect(turn.assistantText).toBeTruthy();

    const summaryPromise = provider.evaluateScenarioSession({
      scenarioPreset: 'coffee_shop',
      topic: 'Cafe',
      dialogueHistory: [{ role: 'user', text: 'I want decaf coffee please.' }],
      targetVocabulary: [{ id: '1', lemma: 'decaf', meaning: 'no caffeine' }],
      usedVocabulary: ['decaf'],
      durationSeconds: 60,
    });
    await vi.advanceTimersByTimeAsync(8000);
    const summary = await summaryPromise;
    expect(summary.dialogueSummary).toBeTruthy();
    expect(summary.conversationFluencyScore).toBeGreaterThanOrEqual(70);

    vi.useRealTimers();
  });
});
