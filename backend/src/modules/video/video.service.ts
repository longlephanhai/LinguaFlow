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

    if (cachedLang === translationLanguage) {
      return {
        videoId: cached.videoId,
        provider: cached.provider,
        videoTitle: cached.videoTitle,
        durationSeconds: cached.durationSeconds,
        translationLanguage: cachedLang,
        segments: this.normalizeSequentialTimings(this.formatSegments(cached.segments)),
      };
    }

    // Legacy cache backfill or different target translation language
    const normalizedCachedSegments = this.normalizeSequentialTimings(
      this.formatSegments(cached.segments),
    );
    const translationResult = await this.fetchTranslationsForBackfill(
      videoId,
      language,
      translationLanguage,
    );

    if (translationResult && translationResult.cues.length > 0) {
      const mergedSegments = this.mergeTranslatedCues(
        normalizedCachedSegments,
        translationResult.cues,
        translationResult.isDirectTlang,
      );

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
    const saved = await this.videoTranscriptModel
      .findOneAndUpdate(
        { provider: 'youtube', videoId, language },
        {
          provider: 'youtube',
          videoId,
          language,
          translationLanguage,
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
        saved?.translationLanguage !== undefined ? saved.translationLanguage : translationLanguage,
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

      const playerResponseMatch =
        pageHtml.match(/ytInitialPlayerResponse\s*=\s*({.+?});(?:var\s|let\s|const\s|<\/script>)/s) ||
        pageHtml.match(/ytInitialPlayerResponse\s*=\s*({.+?});/s);

      if (!playerResponseMatch) return null;

      const playerResponse = JSON.parse(playerResponseMatch[1]);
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
    // 1. Try YouTube server-side translated track via &tlang=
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

    // 2. Fallback: look for a native caption track in translationLanguage
    const nativeTrack = this.findMatchingTrack(captionTracks, translationLanguage);
    if (nativeTrack?.baseUrl) {
      const nativeCues = await this.fetchAndParseSubtitleTrack(nativeTrack.baseUrl);
      if (nativeCues.length > 0) {
        return { cues: nativeCues, isDirectTlang: false };
      }
    }

    return null;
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
