export interface TranscriptSegment {
  index: number;
  startSeconds: number;
  endSeconds: number;
  text: string;
  translation?: string | null;
}

export interface KeywordBlank {
  tokenIndex: number;
  word: string;
  cleanWord: string;
}

export interface FullSentenceDiffItem {
  targetWord: string;
  userWord: string;
  isCorrect: boolean;
}

export interface FullSentenceDiffResult {
  diff: FullSentenceDiffItem[];
  isAllCorrect: boolean;
  errorCount: number;
}

export interface WordEvaluation {
  word: string;
  status: 'correct' | 'minor_error' | 'mispronounced' | 'omitted';
  phonemeFeedback: string | null;
}

export interface ShadowingEvaluationResult {
  overallScore: number;
  transcribedText: string;
  wordsEvaluation: WordEvaluation[];
  generalTips: string;
}

export function findActiveCueIndex(
  segments: TranscriptSegment[],
  currentTime: number,
): number {
  if (!Array.isArray(segments) || segments.length === 0 || !Number.isFinite(currentTime)) {
    return -1;
  }
  // Scan backwards so overlapping ASR cues resolve to the most recently started active cue
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i];
    if (seg.startSeconds <= currentTime && currentTime <= seg.endSeconds) {
      return i;
    }
  }
  return -1;
}

export function formatTime(seconds: number): string {
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safeSeconds / 60);
  const secs = Math.floor(safeSeconds % 60);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export const COMMON_STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'yet',
  'in', 'on', 'at', 'to', 'for', 'with', 'by', 'from', 'up', 'about', 'into', 'over', 'after',
  'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did',
  'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them',
  'my', 'your', 'his', 'her', 'its', 'our', 'their', 'mine', 'yours', 'hers', 'ours', 'theirs',
  'this', 'that', 'these', 'those',
  'can', 'could', 'will', 'would', 'shall', 'should', 'may', 'might', 'must',
  'not', 'no', 'too', 'very', 'just', 'all', 'any', 'both', 'each', 'few', 'more', 'some',
  'there', 'here', 'when', 'where', 'why', 'how', 'what', 'which', 'who', 'whom',
  'of', 'as', 'if', 'then', 'than', 's', 't', 're', 've', 'd', 'll', 'm',
  'youre', 'theyre', 'were', 'dont', 'doesnt', 'didnt', 'wont', 'cant',
]);

function normalizeToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normalizeStemToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/'[a-z]+/g, '')
    .replace(/[^a-z0-9]/g, '');
}

export function getKeywordBlanks(text: string): KeywordBlank[] {
  if (!text || !text.trim()) return [];
  const rawTokens = text.trim().split(/\s+/);
  const candidates: KeywordBlank[] = [];

  rawTokens.forEach((token, idx) => {
    const clean = normalizeStemToken(token);
    if (clean.length >= 3 && !COMMON_STOPWORDS.has(clean)) {
      candidates.push({
        tokenIndex: idx,
        word: token,
        cleanWord: clean,
      });
    }
  });

  if (candidates.length === 0 && rawTokens.length > 0) {
    const sorted = rawTokens
      .map((token, idx) => ({
        tokenIndex: idx,
        word: token,
        cleanWord: normalizeToken(token),
      }))
      .filter((t) => t.cleanWord.length > 0)
      .sort((a, b) => b.cleanWord.length - a.cleanWord.length);

    if (sorted[0]) candidates.push(sorted[0]);
  }

  // Limit to at most 3 key words per segment so practice stays focused
  if (candidates.length > 3) {
    const topIndices = new Set(
      [...candidates]
        .sort((a, b) => b.cleanWord.length - a.cleanWord.length)
        .slice(0, 3)
        .map((c) => c.tokenIndex),
    );
    return candidates.filter((c) => topIndices.has(c.tokenIndex));
  }

  return candidates;
}

export function checkKeywordMatch(target: string, input: string): boolean {
  const cleanInput = normalizeToken(input);
  const cleanTarget = normalizeToken(target);
  if (!cleanInput || !cleanTarget) return false;

  if (cleanInput === cleanTarget) return true;

  const stemTarget = normalizeStemToken(target);
  const stemInput = normalizeStemToken(input);
  return Boolean(stemTarget && stemInput && stemTarget === stemInput);
}

export function computeFullSentenceDiff(target: string, input: string): FullSentenceDiffResult {
  const trimmedTarget = target.trim();
  const trimmedInput = input.trim();
  if (!trimmedTarget) {
    return { diff: [], isAllCorrect: false, errorCount: 0 };
  }

  const targetWords = trimmedTarget.split(/\s+/);
  const userWords = trimmedInput ? trimmedInput.split(/\s+/) : [];

  const diff: FullSentenceDiffItem[] = targetWords.map((targetWord, idx) => {
    const userWord = userWords[idx] || '';
    const isCorrect =
      normalizeToken(targetWord) === normalizeToken(userWord) && normalizeToken(targetWord) !== '';
    return {
      targetWord,
      userWord,
      isCorrect,
    };
  });

  const isAllCorrect =
    diff.length > 0 &&
    diff.every((item) => item.isCorrect) &&
    userWords.length === targetWords.length;

  const errorCount =
    diff.filter((item) => !item.isCorrect).length +
    Math.max(0, userWords.length - targetWords.length);

  return {
    diff,
    isAllCorrect,
    errorCount,
  };
}

export function computeDictationAccuracy(completedCount: number, mistakesCount: number): number {
  const safeCompleted = Math.max(0, completedCount);
  const safeMistakes = Math.max(0, mistakesCount);
  const totalAttempts = safeCompleted + safeMistakes;
  if (totalAttempts === 0) return 100;
  return Math.max(0, Math.min(100, Math.round((safeCompleted / totalAttempts) * 100)));
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to convert audio blob to data URL'));
      }
    };
    reader.onerror = () => {
      reject(reader.error || new Error('FileReader error while converting audio blob'));
    };
    reader.readAsDataURL(blob);
  });
}

