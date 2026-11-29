import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { GetTranscriptDto } from './dto/get-transcript.dto.js';
import {
  TranscriptSegment,
  VideoTranscript,
} from './schemas/video-transcript.schema.js';

const INNERTUBE_CLIENT_VERSION = '20.10.38';
const FETCH_TIMEOUT_MS = 10000;
const GOOGLE_TRANSLATE_BATCH_SIZE = 60;
const GOOGLE_TRANSLATE_MAX_CHARS = 3500;
const GOOGLE_TRANSLATE_CONCURRENCY = 4;
const GOOGLE_TRANSLATE_BUDGET_MS = 8000;
const GOOGLE_TRANSLATE_SUB_BATCH_SIZE = 5;
const GOOGLE_TRANSLATE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
const SUBTITLE_FETCH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/85.0.4183.83 Safari/537.36',
};

interface CaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  vssId?: string;
  isTranslatable?: boolean;
}

interface PlayerCaptionData {
  videoTitle: string;
  durationSeconds: number;
  captionTracks: CaptionTrack[];
}

interface ParsedTranscriptData {
  videoTitle: string;
  durationSeconds: number;
  segments: TranscriptSegment[];
}

interface TranslationFetchResult {
  cues: TranscriptSegment[];
  isDirectTlang: boolean;
}

export interface TranscriptResponse {
  videoId: string;
  provider: string;
  videoTitle: string;
  durationSeconds: number;
  translationLanguage: string | null;
  segments: TranscriptSegment[];
}

@Injectable()
export class VideoService {
  constructor(
    @InjectModel(VideoTranscript.name)
    private readonly videoTranscriptModel: Model<VideoTranscript>,
  ) {}

  extractYouTubeVideoId(urlOrId: string): string | null {
    if (!urlOrId || typeof urlOrId !== 'string') return null;
    const trimmed = urlOrId.trim();

    // Direct 11-char ID
    if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
      return trimmed;
    }

    const patterns = [
      /(?:youtube\.com\/watch\?(?:.*&)?v=)([a-zA-Z0-9_-]{11})/,
      /(?:youtu\.be\/)([a-zA-Z0-9_-]{11})/,
      /(?:youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
      /(?:youtube\.com\/v\/)([a-zA-Z0-9_-]{11})/,
      /(?:youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
    ];

    for (const pattern of patterns) {
      const match = trimmed.match(pattern);
      if (match && match[1]) {
        return match[1];
      }
    }

    return null;
  }

  private normalizeTranslationLanguage(translationLanguage?: string | null): string | null {
    if (translationLanguage === undefined) {
      return 'vi';
    }
    if (translationLanguage === null) {
      return null;
    }
    const normalized = translationLanguage.toLowerCase().trim();
    if (!normalized || normalized === 'none') {
      return null;
    }
    return normalized;
  }

  private buildSegment(
    index: number,
    startSeconds: number,
    endSeconds: number,
    text: string,
    translation: string | null = null,
  ): TranscriptSegment {
    return {
      index,
      startSeconds,
      endSeconds,
      text,
      translation,
    };
  }

  private formatSegments(
    segments: TranscriptSegment[],
    stripTranslation = false,
  ): TranscriptSegment[] {
    return segments.map((seg) =>
      this.buildSegment(
        seg.index,
        seg.startSeconds,
        seg.endSeconds,
        seg.text,
        stripTranslation ? null : (seg.translation ?? null),
      ),
    );
  }

  private normalizeSequentialTimings(segments: TranscriptSegment[]): TranscriptSegment[] {
    const sorted = [...segments].sort((a, b) => {
      if (a.startSeconds !== b.startSeconds) return a.startSeconds - b.startSeconds;
      return a.index - b.index;
    });

    return sorted.map((seg, i) => {
      let nextStart: number | null = null;
      for (let j = i + 1; j < sorted.length; j++) {
        if (sorted[j].startSeconds > seg.startSeconds) {
          nextStart = sorted[j].startSeconds;
          break;
        }
      }

      let endSeconds = seg.endSeconds;
      if (nextStart !== null && endSeconds > nextStart) {
        endSeconds = Math.max(seg.startSeconds, Number(nextStart.toFixed(2)));
      }

      return this.buildSegment(
        i,
        seg.startSeconds,
        endSeconds,
        seg.text,
        seg.translation ?? null,
      );
    });
  }

  private validateCaptionTrackUrl(rawUrl: string): URL | null {
    if (!rawUrl || typeof rawUrl !== 'string') {
      return null;
    }

    try {
      const url = new URL(rawUrl);
      if (url.protocol !== 'https:' || url.username || url.password) {
        return null;
      }

      const hostname = url.hostname.toLowerCase();
      const isAllowedHost =
        hostname === 'youtube.com' ||
        hostname.endsWith('.youtube.com') ||
        hostname === 'googlevideo.com' ||
        hostname.endsWith('.googlevideo.com');

      return isAllowedHost ? url : null;
    } catch {
      return null;
    }
  }

  async getTranscript(dto: GetTranscriptDto): Promise<TranscriptResponse> {
    const videoId = this.extractYouTubeVideoId(dto.videoUrl);
    if (!videoId) {
      throw new BadRequestException('Invalid YouTube URL or video ID.');
    }

    const language = (dto.language || 'en').toLowerCase().trim();
    const normalizedTranslation = this.normalizeTranslationLanguage(dto.translationLanguage);
    const translationLanguage = normalizedTranslation === language ? null : normalizedTranslation;

    // 1. Check database cache
    const cached = await this.videoTranscriptModel
      .findOne({ provider: 'youtube', videoId, language })
      .lean();

    if (cached && cached.segments && cached.segments.length > 0) {
      return this.handleCachedTranscript(cached, videoId, language, translationLanguage);
    }

    // 2. Fetch real live transcript via YouTube InnerTube API (Android Client)
    const liveData = await this.fetchViaInnerTube(videoId, language, translationLanguage);
    if (liveData && liveData.segments.length > 0) {
      return this.persistAndFormatTranscript(videoId, language, translationLanguage, liveData);
    }

    // 3. Fallback: Fetch via YouTube Watch page HTML (web scrape)
    const webData = await this.fetchViaWebScrape(videoId, language, translationLanguage);
    if (webData && webData.segments.length > 0) {
      return this.persistAndFormatTranscript(videoId, language, translationLanguage, webData);
    }

    throw new NotFoundException('Subtitles track contained no readable dialogue segments.');
  }

  private async handleCachedTranscript(
    cached: {
      videoId: string;
      provider: string;
      videoTitle: string;
      durationSeconds: number;
      translationLanguage?: string | null;
      segments: TranscriptSegment[];
    },
    videoId: string,
    language: string,
    translationLanguage: string | null,
  ): Promise<TranscriptResponse> {
    if (translationLanguage === null) {
      return {
        videoId: cached.videoId,
        provider: cached.provider,
        videoTitle: cached.videoTitle,
        durationSeconds: cached.durationSeconds,
        translationLanguage: null,
        segments: this.normalizeSequentialTimings(this.formatSegments(cached.segments, true)),
      };
    }

    const cachedLang = cached.translationLanguage ?? undefined;
    const hasCachedTranslations = cached.segments.some((s) => Boolean(s.translation));

    if (cachedLang === translationLanguage && hasCachedTranslations) {
      return {
        videoId: cached.videoId,
        provider: cached.provider,
        videoTitle: cached.videoTitle,
        durationSeconds: cached.durationSeconds,
        translationLanguage: cachedLang,
        segments: this.normalizeSequentialTimings(this.formatSegments(cached.segments)),
      };
    }

    // Legacy cache backfill, self-healing poisoned empty cache, or different target translation language
    const normalizedCachedSegments = this.normalizeSequentialTimings(
      this.formatSegments(cached.segments),
    );
    const translationResult = await this.fetchTranslationsForBackfill(
      videoId,
      language,
      translationLanguage,
    );

    let mergedSegments: TranscriptSegment[] | null = null;
    if (translationResult && translationResult.cues.length > 0) {
      mergedSegments = this.mergeTranslatedCues(
        normalizedCachedSegments,
        translationResult.cues,
        translationResult.isDirectTlang,
      );
    } else {
      const googleTranslated = await this.translateSegmentsViaGoogle(
        normalizedCachedSegments,
        language,
        translationLanguage,
      );
      if (googleTranslated.some((s) => Boolean(s.translation))) {
        mergedSegments = googleTranslated;
      }
    }

    if (mergedSegments && mergedSegments.some((s) => Boolean(s.translation))) {
      const updated = await this.videoTranscriptModel
        .findOneAndUpdate(
          { provider: 'youtube', videoId, language },
          {
            translationLanguage,
            segments: mergedSegments,
          },
          { returnDocument: 'after' },
        )
        .lean();

      return {
        videoId: updated?.videoId || cached.videoId,
        provider: updated?.provider || cached.provider,
        videoTitle: updated?.videoTitle || cached.videoTitle,
        durationSeconds: updated?.durationSeconds ?? cached.durationSeconds,
        translationLanguage:
          updated?.translationLanguage !== undefined
            ? updated.translationLanguage
            : translationLanguage,
        segments: this.normalizeSequentialTimings(
          this.formatSegments(updated?.segments || mergedSegments),
        ),
      };
    }

    // Graceful fallback: translation could not be fetched; return existing segments without throwing
    return {
      videoId: cached.videoId,
      provider: cached.provider,
      videoTitle: cached.videoTitle,
      durationSeconds: cached.durationSeconds,
      translationLanguage: null,
      segments: this.normalizeSequentialTimings(this.formatSegments(cached.segments, true)),
    };
  }

  private async persistAndFormatTranscript(
    videoId: string,
    language: string,
    translationLanguage: string | null,
    data: ParsedTranscriptData,
  ): Promise<TranscriptResponse> {
    const hasTranslations = data.segments.some((s) => Boolean(s.translation));
    const persistedTranslationLanguage = hasTranslations ? translationLanguage : null;

    const saved = await this.videoTranscriptModel
      .findOneAndUpdate(
        { provider: 'youtube', videoId, language },
        {
          provider: 'youtube',
          videoId,
          language,
          translationLanguage: persistedTranslationLanguage,
          videoTitle: data.videoTitle,
          durationSeconds: data.durationSeconds,
          segments: data.segments,
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      )
      .lean();

    return {
      videoId: saved?.videoId || videoId,
      provider: saved?.provider || 'youtube',
      videoTitle: saved?.videoTitle || data.videoTitle,
      durationSeconds: saved?.durationSeconds ?? data.durationSeconds,
      translationLanguage:
        saved?.translationLanguage !== undefined
          ? saved.translationLanguage
          : persistedTranslationLanguage,
      segments: this.formatSegments(saved?.segments || data.segments),
    };
  }

  private async fetchTranslationsForBackfill(
    videoId: string,
    language: string,
    translationLanguage: string,
  ): Promise<TranslationFetchResult | null> {
    const fetchers = [
      () => this.fetchInnerTubePlayerData(videoId),
      () => this.fetchWebScrapePlayerData(videoId),
    ];

    for (const fetchPlayerData of fetchers) {
      const playerData = await fetchPlayerData();
      if (!playerData) continue;

      const primaryTrack = this.selectPrimaryTrack(playerData.captionTracks, language);
      const translated = await this.fetchTranslationCues(
        playerData.captionTracks,
        primaryTrack,
        translationLanguage,
      );
      if (translated && translated.cues.length > 0) {
        return translated;
      }
    }

    return null;
  }

  /**
   * Fetches the authentic YouTube transcript using official InnerTube Android player API
   */
  private async fetchViaInnerTube(
    videoId: string,
    language: string,
    translationLanguage: string | null,
  ): Promise<ParsedTranscriptData | null> {
    const playerData = await this.fetchInnerTubePlayerData(videoId);
    if (!playerData) return null;
    return this.fetchTranscriptFromPlayerData(playerData, language, translationLanguage);
  }

  private async fetchInnerTubePlayerData(videoId: string): Promise<PlayerCaptionData | null> {
    try {
      const resp = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': `com.google.android.youtube/${INNERTUBE_CLIENT_VERSION} (Linux; U; Android 14)`,
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'ANDROID',
              clientVersion: INNERTUBE_CLIENT_VERSION,
            },
          },
          videoId,
        }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      if (!resp.ok) return null;
      const data = await resp.json();
      const captionTracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (!captionTracks || !Array.isArray(captionTracks) || captionTracks.length === 0) {
        return null;
      }

      return {
        videoTitle: data?.videoDetails?.title || 'YouTube Video',
        durationSeconds: parseInt(data?.videoDetails?.lengthSeconds, 10) || 0,
        captionTracks,
      };
    } catch {
      return null;
    }
  }

  /**
   * Fallback scraper from watch page
   */
  private async fetchViaWebScrape(
    videoId: string,
    language: string,
    translationLanguage: string | null,
  ): Promise<ParsedTranscriptData | null> {
    const playerData = await this.fetchWebScrapePlayerData(videoId);
    if (!playerData) return null;
    return this.fetchTranscriptFromPlayerData(playerData, language, translationLanguage);
  }

  private async fetchWebScrapePlayerData(videoId: string): Promise<PlayerCaptionData | null> {
    try {
      const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
      const response = await fetch(watchUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) return null;
      const pageHtml = await response.text();

      const jsonText = this.extractJsonObjectAfter(pageHtml, 'ytInitialPlayerResponse');
      if (!jsonText) return null;

      const playerResponse = JSON.parse(jsonText);
      const captionTracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (!captionTracks || !Array.isArray(captionTracks) || captionTracks.length === 0) {
        return null;
      }

      return {
        videoTitle: playerResponse?.videoDetails?.title || 'YouTube Video',
        durationSeconds: parseInt(playerResponse?.videoDetails?.lengthSeconds, 10) || 0,
        captionTracks,
      };
    } catch {
      return null;
    }
  }

  private extractJsonObjectAfter(html: string, marker: string): string | null {
    const escapedMarker = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const markerPattern = new RegExp(`${escapedMarker}\\s*=\\s*\\{`);
    const match = markerPattern.exec(html);
    if (!match) {
      return null;
    }

    const startIndex = match.index + match[0].length - 1;
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = startIndex; i < html.length; i++) {
      const ch = html[i];

      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          return html.slice(startIndex, i + 1);
        }
      }
    }

    return null;
  }

  private selectPrimaryTrack(captionTracks: CaptionTrack[], language: string): CaptionTrack {
    return this.findMatchingTrack(captionTracks, language) || captionTracks[0];
  }

  private findMatchingTrack(
    captionTracks: CaptionTrack[],
    language: string,
  ): CaptionTrack | undefined {
    return (
      captionTracks.find(
        (t) => t.languageCode?.toLowerCase() === language && !t.vssId?.includes('asr'),
      ) ||
      captionTracks.find((t) => t.languageCode?.toLowerCase() === language) ||
      captionTracks.find((t) => t.languageCode?.toLowerCase()?.startsWith(language))
    );
  }

  private async fetchTranscriptFromPlayerData(
    playerData: PlayerCaptionData,
    language: string,
    translationLanguage: string | null,
  ): Promise<ParsedTranscriptData | null> {
    const primaryTrack = this.selectPrimaryTrack(playerData.captionTracks, language);
    if (!primaryTrack?.baseUrl) return null;

    const primarySegments = await this.fetchAndParseSubtitleTrack(primaryTrack.baseUrl);
    if (primarySegments.length === 0) return null;

    let segments = primarySegments;
    if (translationLanguage && translationLanguage !== language) {
      const translationResult = await this.fetchTranslationCues(
        playerData.captionTracks,
        primaryTrack,
        translationLanguage,
      );
      if (translationResult && translationResult.cues.length > 0) {
        segments = this.mergeTranslatedCues(
          primarySegments,
          translationResult.cues,
          translationResult.isDirectTlang,
        );
      } else {
        segments = await this.translateSegmentsViaGoogle(
          primarySegments,
          language,
          translationLanguage,
        );
      }
    }

    return {
      videoTitle: playerData.videoTitle,
      durationSeconds: playerData.durationSeconds,
      segments,
    };
  }

  private buildTranslatedTrackUrl(baseUrl: string, translationLanguage: string): string | null {
    const url = this.validateCaptionTrackUrl(baseUrl);
    if (!url) {
      return null;
    }
    url.searchParams.set('tlang', translationLanguage);
    return url.toString();
  }

  private async fetchTranslationCues(
    captionTracks: CaptionTrack[],
    primaryTrack: CaptionTrack,
    translationLanguage: string,
  ): Promise<TranslationFetchResult | null> {
    // 1. Prefer native caption track in translationLanguage (avoids unnecessary &tlang= 429s)
    const nativeTrack = this.findMatchingTrack(captionTracks, translationLanguage);
    if (nativeTrack && nativeTrack !== primaryTrack && nativeTrack.baseUrl) {
      const nativeCues = await this.fetchAndParseSubtitleTrack(nativeTrack.baseUrl);
      if (nativeCues.length > 0) {
        return { cues: nativeCues, isDirectTlang: false };
      }
    }

    // 2. Fallback: Try YouTube server-side translated track via &tlang=
    if (primaryTrack.baseUrl && primaryTrack.isTranslatable !== false) {
      const translatedUrl = this.buildTranslatedTrackUrl(
        primaryTrack.baseUrl,
        translationLanguage,
      );
      if (translatedUrl) {
        const tlangCues = await this.fetchAndParseSubtitleTrack(translatedUrl);
        if (tlangCues.length > 0) {
          return { cues: tlangCues, isDirectTlang: true };
        }
      }
    }

    return null;
  }

  private async translateSegmentsViaGoogle(
    segments: TranscriptSegment[],
    sourceLanguage: string,
    targetLanguage: string,
  ): Promise<TranscriptSegment[]> {
    const batches: Array<{ indices: number[]; texts: string[] }> = [];
    let currentIndices: number[] = [];
    let currentTexts: string[] = [];
    let currentChars = 0;

    for (let i = 0; i < segments.length; i++) {
      const cleaned = segments[i].text.replace(/[\r\n]+/g, ' ').trim();
      if (!cleaned) continue;

      const addedChars = currentTexts.length > 0 ? 1 + cleaned.length : cleaned.length;
      if (
        currentTexts.length > 0 &&
        (currentTexts.length >= GOOGLE_TRANSLATE_BATCH_SIZE ||
          currentChars + addedChars > GOOGLE_TRANSLATE_MAX_CHARS)
      ) {
        batches.push({ indices: currentIndices, texts: currentTexts });
        currentIndices = [];
        currentTexts = [];
        currentChars = 0;
      }

      currentIndices.push(i);
      currentTexts.push(cleaned);
      currentChars += currentTexts.length > 1 ? 1 + cleaned.length : cleaned.length;
    }

    if (currentTexts.length > 0) {
      batches.push({ indices: currentIndices, texts: currentTexts });
    }

    if (batches.length === 0) {
      return segments;
    }

    const translations = Array.from<string | null>({ length: segments.length }).fill(null);
    const sl = sourceLanguage || 'en';
    const startedAt = Date.now();
    let rateLimited = false;

    for (let i = 0; i < batches.length; i += GOOGLE_TRANSLATE_CONCURRENCY) {
      const elapsedMs = Date.now() - startedAt;
      if (elapsedMs >= GOOGLE_TRANSLATE_BUDGET_MS || rateLimited) {
        break;
      }

      const round = batches.slice(i, i + GOOGLE_TRANSLATE_CONCURRENCY);
      const roundResults = await Promise.all(
        round.map((batch) =>
          this.translateBatchWithFallback(batch.texts, sl, targetLanguage, startedAt),
        ),
      );

      for (let r = 0; r < round.length; r++) {
        const batch = round[r];
        const result = roundResults[r];
        if (result.rateLimited) {
          rateLimited = true;
        }
        for (let j = 0; j < batch.indices.length; j++) {
          translations[batch.indices[j]] = result.translations[j] ?? null;
        }
      }
    }

    return segments.map((seg, idx) =>
      this.buildSegment(
        seg.index,
        seg.startSeconds,
        seg.endSeconds,
        seg.text,
        translations[idx] ?? null,
      ),
    );
  }

  private async translateBatchWithFallback(
    texts: string[],
    sourceLanguage: string,
    targetLanguage: string,
    startedAt: number,
  ): Promise<{ translations: Array<string | null>; rateLimited: boolean }> {
    if (texts.length === 0) {
      return { translations: [], rateLimited: false };
    }

    if (texts.length === 1) {
      const single = await this.fetchGoogleTranslateJoined(
        texts[0],
        sourceLanguage,
        targetLanguage,
        startedAt,
      );
      return { translations: [single.text], rateLimited: single.rateLimited };
    }

    const joinedQuery = texts.join('\n');
    const joinedResult = await this.fetchGoogleTranslateJoined(
      joinedQuery,
      sourceLanguage,
      targetLanguage,
      startedAt,
    );

    if (joinedResult.rateLimited || !joinedResult.text) {
      return {
        translations: Array.from<string | null>({ length: texts.length }).fill(null),
        rateLimited: joinedResult.rateLimited,
      };
    }

    const lines = joinedResult.text
      .replace(/\r?\n$/, '')
      .split(/\r?\n/)
      .map((line) => line.trim());

    if (lines.length === texts.length) {
      return { translations: lines.map((line) => line || null), rateLimited: false };
    }

    // Mismatched line count: split into smaller sub-chunks so alignment never drifts
    const step = texts.length > GOOGLE_TRANSLATE_SUB_BATCH_SIZE ? GOOGLE_TRANSLATE_SUB_BATCH_SIZE : 1;
    const results: Array<string | null> = [];
    for (let i = 0; i < texts.length; i += step) {
      if (Date.now() - startedAt >= GOOGLE_TRANSLATE_BUDGET_MS) {
        while (results.length < texts.length) {
          results.push(null);
        }
        return { translations: results, rateLimited: false };
      }

      const subChunk = texts.slice(i, i + step);
      const subResult = await this.translateBatchWithFallback(
        subChunk,
        sourceLanguage,
        targetLanguage,
        startedAt,
      );
      results.push(...subResult.translations);
      if (subResult.rateLimited) {
        while (results.length < texts.length) {
          results.push(null);
        }
        return { translations: results, rateLimited: true };
      }
    }

    return { translations: results, rateLimited: false };
  }

  private async fetchGoogleTranslateJoined(
    text: string,
    sourceLanguage: string,
    targetLanguage: string,
    startedAt: number,
  ): Promise<{ text: string | null; rateLimited: boolean }> {
    const remainingBudgetMs = GOOGLE_TRANSLATE_BUDGET_MS - (Date.now() - startedAt);
    if (remainingBudgetMs <= 0) {
      return { text: null, rateLimited: false };
    }

    try {
      const body = new URLSearchParams({
        client: 'gtx',
        sl: sourceLanguage || 'en',
        tl: targetLanguage,
        dt: 't',
        q: text,
      });

      const response = await fetch(GOOGLE_TRANSLATE_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(Math.max(1, Math.min(FETCH_TIMEOUT_MS, remainingBudgetMs))),
      });

      if (response.status === 429) {
        return { text: null, rateLimited: true };
      }

      if (!response.ok) {
        return { text: null, rateLimited: false };
      }

      const json = (await response.json()) as unknown;
      if (!Array.isArray(json) || !Array.isArray(json[0])) {
        return { text: null, rateLimited: false };
      }

      const translated = (json[0] as unknown[])
        .map((entry) => (Array.isArray(entry) && typeof entry[0] === 'string' ? entry[0] : ''))
        .join('')
        .trim();

      return { text: translated || null, rateLimited: false };
    } catch {
      return { text: null, rateLimited: false };
    }
  }

  private mergeTranslatedCues(
    primarySegments: TranscriptSegment[],
    translatedCues: TranscriptSegment[],
    isDirectTlang: boolean,
  ): TranscriptSegment[] {
    if (isDirectTlang && translatedCues.length === primarySegments.length) {
      return primarySegments.map((seg, idx) =>
        this.buildSegment(
          seg.index,
          seg.startSeconds,
          seg.endSeconds,
          seg.text,
          translatedCues[idx]?.text || null,
        ),
      );
    }

    return primarySegments.map((seg) => {
      const sStart = seg.startSeconds;
      const sEnd = Math.max(seg.endSeconds, seg.startSeconds + 0.1);
      const sMid = (sStart + sEnd) / 2;

      const overlapping: Array<{
        cue: TranscriptSegment;
        overlap: number;
        cMid: number;
        cDur: number;
      }> = [];

      for (const cue of translatedCues) {
        const cStart = cue.startSeconds;
        const cEnd = Math.max(cue.endSeconds, cue.startSeconds + 0.1);
        const overlap = Math.min(sEnd, cEnd) - Math.max(sStart, cStart);
        if (overlap > 0) {
          overlapping.push({
            cue,
            overlap,
            cMid: (cStart + cEnd) / 2,
            cDur: cEnd - cStart,
          });
        }
      }

      if (overlapping.length === 0) {
        return this.buildSegment(seg.index, seg.startSeconds, seg.endSeconds, seg.text, null);
      }

      // Cues whose midpoint lies inside [sStart, sEnd] with meaningful overlap
      const midpointMatches = overlapping.filter(
        (item) =>
          item.cMid >= sStart &&
          item.cMid <= sEnd &&
          item.overlap >= Math.min(0.25, item.cDur * 0.5),
      );

      let translationText: string | null = null;
      if (midpointMatches.length > 0) {
        translationText = midpointMatches
          .map((item) => item.cue.text)
          .filter(Boolean)
          .join(' ')
          .trim();
      } else {
        // Otherwise pick the single cue with largest time overlap (tie-break by closest midpoint)
        overlapping.sort((a, b) => {
          if (b.overlap !== a.overlap) return b.overlap - a.overlap;
          return Math.abs(a.cMid - sMid) - Math.abs(b.cMid - sMid);
        });
        translationText = overlapping[0].cue.text || null;
      }

      return this.buildSegment(
        seg.index,
        seg.startSeconds,
        seg.endSeconds,
        seg.text,
        translationText || null,
      );
    });
  }

  private async fetchAndParseSubtitleTrack(rawUrl: string): Promise<TranscriptSegment[]> {
    const validatedUrl = this.validateCaptionTrackUrl(rawUrl);
    if (!validatedUrl) {
      return [];
    }

    try {
      const response = await fetch(validatedUrl.toString(), {
        headers: SUBTITLE_FETCH_HEADERS,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) return [];

      const rawText = await response.text();
      if (!rawText) return [];

      return this.parseSubtitlePayload(rawText);
    } catch {
      return [];
    }
  }

  private parseSubtitlePayload(rawText: string): TranscriptSegment[] {
    let segments: TranscriptSegment[] = [];
    try {
      const json3 = JSON.parse(rawText);
      if (json3?.events && Array.isArray(json3.events)) {
        let segIndex = 0;
        for (const ev of json3.events) {
          if (!ev.segs || !Array.isArray(ev.segs)) continue;
          const text = ev.segs
            .map((s: any) => s.utf8 || '')
            .join('')
            .replace(/\n+/g, ' ')
            .trim();
          if (!text || text === '\n') continue;

          const startSeconds = Number((ev.tStartMs / 1000).toFixed(2));
          const dur = (ev.dDurationMs || 0) / 1000;
          const endSeconds = Number((startSeconds + dur).toFixed(2));

          segments.push(this.buildSegment(segIndex++, startSeconds, endSeconds, text, null));
        }
      }
    } catch {
      // Fallback to XML
      segments = this.parseXmlSubtitles(rawText);
    }

    if (segments.length === 0) {
      segments = this.parseXmlSubtitles(rawText);
    }

    return this.normalizeSequentialTimings(segments);
  }

  private parseXmlSubtitles(xml: string): TranscriptSegment[] {
    const segments: TranscriptSegment[] = [];
    const regex =
      /<p\s+t="(\d+)"\s+d="(\d+)"[^>]*>([\s\S]*?)<\/p>|<text\s+start="([\d.]+)"\s+dur="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/gi;
    let m: RegExpExecArray | null;
    let index = 0;

    while ((m = regex.exec(xml)) !== null) {
      let startSeconds: number;
      let endSeconds: number;
      let rawText: string;

      if (m[1] !== undefined) {
        startSeconds = Number((parseInt(m[1], 10) / 1000).toFixed(2));
        const dur = parseInt(m[2], 10) / 1000;
        endSeconds = Number((startSeconds + dur).toFixed(2));
        rawText = m[3];
      } else {
        startSeconds = Number(parseFloat(m[4]).toFixed(2));
        const dur = parseFloat(m[5]) || 0;
        endSeconds = Number((startSeconds + dur).toFixed(2));
        rawText = m[6];
      }

      const text = rawText
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\n+/g, ' ')
        .trim();

      if (text) {
        segments.push(this.buildSegment(index++, startSeconds, endSeconds, text, null));
      }
    }

    return segments;
  }
}
