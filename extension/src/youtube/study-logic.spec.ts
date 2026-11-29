import { describe, it, expect, afterEach } from 'vitest';
import {
  blobToDataUrl,
  checkKeywordMatch,
  COMMON_STOPWORDS,
  computeDictationAccuracy,
  computeFullSentenceDiff,
  findActiveCueIndex,
  formatTime,
  getKeywordBlanks,
  type TranscriptSegment,
} from './study-logic.js';
import { classifyMicError, MicRecorderError } from './audio-recorder.js';

describe('YouTube Study Logic - formatTime', () => {
  it('formats seconds into MM:SS', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(9)).toBe('00:09');
    expect(formatTime(65)).toBe('01:05');
    expect(formatTime(600)).toBe('10:00');
  });

  it('clamps negative and non-finite inputs to 00:00', () => {
    expect(formatTime(-12)).toBe('00:00');
    expect(formatTime(Number.NaN)).toBe('00:00');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('00:00');
  });
});

describe('YouTube Study Logic - getKeywordBlanks', () => {
  it('excludes common stopwords and selects up to 3 longest content words', () => {
    expect(COMMON_STOPWORDS.has('the')).toBe(true);
    const blanks = getKeywordBlanks(
      'The startup needs to scale its infrastructure rapidly across markets.',
    );

    expect(blanks.length).toBe(3);
    const cleanWords = blanks.map((b) => b.cleanWord);
    expect(cleanWords).toContain('infrastructure');
    expect(cleanWords).not.toContain('the');
    expect(cleanWords).not.toContain('to');
  });

  it('falls back to longest token when all words are stopwords or short', () => {
    const blanks = getKeywordBlanks('It is on the');
    expect(blanks.length).toBe(1);
    expect(blanks[0].cleanWord).toBe('the');
  });

  it('returns empty array for empty or whitespace strings', () => {
    expect(getKeywordBlanks('')).toEqual([]);
    expect(getKeywordBlanks('   ')).toEqual([]);
  });
});

describe('YouTube Study Logic - checkKeywordMatch', () => {
  it('matches case-insensitively and ignores punctuation', () => {
    expect(checkKeywordMatch('infrastructure', 'Infrastructure!')).toBe(true);
    expect(checkKeywordMatch('scale', '  SCALE  ')).toBe(true);
  });

  it('handles apostrophe stems cleanly', () => {
    expect(checkKeywordMatch("company's", 'company')).toBe(true);
  });

  it('rejects empty inputs and misspelled words', () => {
    expect(checkKeywordMatch('infrastructure', '')).toBe(false);
    expect(checkKeywordMatch('', 'infrastructure')).toBe(false);
    expect(checkKeywordMatch('infrastructure', 'infrastructur')).toBe(false);
  });
});

describe('YouTube Study Logic - computeFullSentenceDiff', () => {
  it('marks 100% matching sentences as isAllCorrect with 0 errors', () => {
    const res = computeFullSentenceDiff(
      'The startup needs to scale.',
      'the startup needs to scale',
    );
    expect(res.isAllCorrect).toBe(true);
    expect(res.errorCount).toBe(0);
    expect(res.diff.every((d) => d.isCorrect)).toBe(true);
  });

  it('detects word mismatches and missing words', () => {
    const res = computeFullSentenceDiff(
      'The startup needs to scale',
      'The startup need to',
    );
    expect(res.isAllCorrect).toBe(false);
    expect(res.errorCount).toBe(2);
    expect(res.diff[2]).toEqual({
      targetWord: 'needs',
      userWord: 'need',
      isCorrect: false,
    });
    expect(res.diff[4]).toEqual({
      targetWord: 'scale',
      userWord: '',
      isCorrect: false,
    });
  });

  it('counts extra trailing words in errorCount', () => {
    const res = computeFullSentenceDiff('Hello world', 'Hello world extra words');
    expect(res.isAllCorrect).toBe(false);
    expect(res.errorCount).toBe(2);
  });
});

describe('YouTube Study Logic - computeDictationAccuracy', () => {
  it('computes bounded 0-100 accuracy score', () => {
    expect(computeDictationAccuracy(0, 0)).toBe(100);
    expect(computeDictationAccuracy(10, 0)).toBe(100);
    expect(computeDictationAccuracy(4, 1)).toBe(80);
    expect(computeDictationAccuracy(0, 4)).toBe(0);
    expect(computeDictationAccuracy(-2, -1)).toBe(100);
  });
});

describe('YouTube Study Logic - blobToDataUrl', () => {
  const originalFileReader = globalThis.FileReader;

  afterEach(() => {
    globalThis.FileReader = originalFileReader;
  });

  it('resolves with FileReader string result', async () => {
    class MockFileReader {
      result: string | ArrayBuffer | null = null;
      error: Error | null = null;
      onloadend: (() => void) | null = null;
      onerror: (() => void) | null = null;

      readAsDataURL(_blob: Blob) {
        this.result = 'data:audio/webm;base64,AAAA';
        this.onloadend?.();
      }
    }

    (globalThis as unknown as { FileReader: typeof FileReader }).FileReader =
      MockFileReader as unknown as typeof FileReader;

    const blob = new Blob(['test'], { type: 'audio/webm' });
    await expect(blobToDataUrl(blob)).resolves.toBe('data:audio/webm;base64,AAAA');
  });

  it('rejects when FileReader fails', async () => {
    class FailingFileReader {
      result: string | ArrayBuffer | null = null;
      error = new Error('Read failed');
      onloadend: (() => void) | null = null;
      onerror: (() => void) | null = null;

      readAsDataURL(_blob: Blob) {
        this.onerror?.();
      }
    }

    (globalThis as unknown as { FileReader: typeof FileReader }).FileReader =
      FailingFileReader as unknown as typeof FileReader;

    const blob = new Blob(['test'], { type: 'audio/webm' });
    await expect(blobToDataUrl(blob)).rejects.toThrow('Read failed');
  });
});

describe('Audio Recorder - classifyMicError', () => {
  it('classifies NotAllowedError as PERMISSION_DENIED', () => {
    const err = classifyMicError({ name: 'NotAllowedError', message: 'Denied' });
    expect(err).toBeInstanceOf(MicRecorderError);
    expect(err.code).toBe('PERMISSION_DENIED');
  });

  it('classifies NotFoundError as NOT_FOUND', () => {
    const err = classifyMicError({ name: 'NotFoundError', message: 'No mic' });
    expect(err.code).toBe('NOT_FOUND');
  });

  it('returns existing MicRecorderError unchanged', () => {
    const original = new MicRecorderError('UNSUPPORTED', 'No mediaDevices');
    expect(classifyMicError(original)).toBe(original);
  });
});

describe('YouTube Study Logic - findActiveCueIndex', () => {
  const overlappingAsrSegments: TranscriptSegment[] = [
    { index: 0, startSeconds: 25, endSeconds: 28.5, text: 'First overlapping cue' },
    { index: 1, startSeconds: 27, endSeconds: 30.5, text: 'Second overlapping cue' },
    { index: 2, startSeconds: 28, endSeconds: 32, text: 'Newest active cue' },
  ];

  it('selects the most recently started cue when ASR segments overlap', () => {
    expect(findActiveCueIndex(overlappingAsrSegments, 26)).toBe(0);
    expect(findActiveCueIndex(overlappingAsrSegments, 27.5)).toBe(1);
    expect(findActiveCueIndex(overlappingAsrSegments, 28.0)).toBe(2);
    expect(findActiveCueIndex(overlappingAsrSegments, 29.5)).toBe(2);
  });

  it('returns -1 when outside all cue ranges, empty, or non-finite time', () => {
    expect(findActiveCueIndex(overlappingAsrSegments, 10)).toBe(-1);
    expect(findActiveCueIndex(overlappingAsrSegments, 35)).toBe(-1);
    expect(findActiveCueIndex([], 28)).toBe(-1);
    expect(findActiveCueIndex(overlappingAsrSegments, Number.NaN)).toBe(-1);
  });
});

