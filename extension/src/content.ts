// Content Script enforcing Architecture §8 Privacy Boundary & Phase 2 Video Features
import { YouTubeStudyPanel } from './youtube/study-panel.js';
import { findActiveCueIndex, type TranscriptSegment } from './youtube/study-logic.js';
import {
  DEFAULT_SUBTITLE_SETTINGS,
  type SubtitleSettings,
  applySubtitleSettingsToContainer,
  loadSubtitleSettings,
  subscribeSubtitleSettings,
} from './youtube/subtitle-settings.js';
import {
  EXTENSION_CONTEXT_INVALIDATED_ERROR,
  EXTENSION_CONTEXT_INVALIDATED_MESSAGE,
  isExtensionContextValid,
  safeSendRuntimeMessage,
} from './youtube/runtime-bridge.js';

export interface MediaMetadataPayload {
  provider: 'youtube' | 'netflix' | 'web';
  videoId: string | null;
  timestampSeconds: number | null;
  videoTitle: string | null;
  audioSnippetUrl?: string | null;
}

export interface SubtitleSegment {
  index: number;
  startSeconds: number;
  endSeconds: number;
  text: string;
  translation: string | null;
}

export interface SubtitleToken {
  text: string;
  isWord: boolean;
}

let triggerBtn: HTMLElement | null = null;
let popupCard: HTMLElement | null = null;

function removeElements() {
  if (triggerBtn) {
    triggerBtn.remove();
    triggerBtn = null;
  }
  if (popupCard) {
    popupCard.remove();
    popupCard = null;
  }
}

/**
 * Extracts immediate sentence context around selected text without reading full DOM.
 * Adheres strictly to ARCHITECTURE.md §8 & PRD FR-EXT-002.
 */
export function extractContextFromText(parentText: string, selectedText: string): string {
  if (!parentText) return selectedText;

  const sentences = parentText.split(/(?<=[.!?])\s+/);
  const matchedSentence = sentences.find((s) => s.includes(selectedText));

  if (matchedSentence && matchedSentence.length <= 400) {
    return matchedSentence.trim();
  }

  const idx = parentText.indexOf(selectedText);
  if (idx !== -1) {
    const start = Math.max(0, idx - 100);
    const end = Math.min(parentText.length, idx + selectedText.length + 100);
    return parentText.substring(start, end).trim();
  }

  return selectedText;
}

function extractContext(selection: Selection, selectedText: string): string {
  const anchorNode = selection.anchorNode;
  if (!anchorNode) return selectedText;

  const parentElement =
    anchorNode.nodeType === Node.TEXT_NODE
      ? anchorNode.parentElement
      : (anchorNode as HTMLElement);

  if (!parentElement) return selectedText;

  const parentText = parentElement.textContent || '';
  return extractContextFromText(parentText, selectedText);
}

/**
 * Tokenizes subtitle sentence into words and whitespace/punctuation tokens.
 */
export function tokenizeSubtitleSentence(sentence: string): SubtitleToken[] {
  if (!sentence) return [];
  const tokens: SubtitleToken[] = [];
  const regex = /([a-zA-Z0-9'’-]+)|([^a-zA-Z0-9'’-]+)/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(sentence)) !== null) {
    if (match[1]) {
      tokens.push({ text: match[1], isWord: true });
    } else if (match[2]) {
      tokens.push({ text: match[2], isWord: false });
    }
  }
  return tokens;
}

if (typeof document !== 'undefined') {
  document.addEventListener('mouseup', (e: MouseEvent) => {
    // If clicking inside our popup or video subtitle overlay, ignore
    if (popupCard && popupCard.contains(e.target as Node)) {
      return;
    }

    const subContainer = document.getElementById('linguaflow-yt-subtitles');
    if (subContainer && subContainer.contains(e.target as Node)) {
      return;
    }

    const studyPanelEl = document.getElementById('linguaflow-study-panel');
    if (studyPanelEl && studyPanelEl.contains(e.target as Node)) {
      return;
    }

    const studyPillEl = document.getElementById('linguaflow-study-pill');
    if (studyPillEl && studyPillEl.contains(e.target as Node)) {
      return;
    }

    const selection = window.getSelection();
    const selectedText = selection?.toString().trim();

    // FR-EXT-001 AC-2: Selection must be non-empty, non-whitespace, and <= 200 chars
    if (!selection || !selectedText || selectedText.length > 200) {
      removeElements();
      return;
    }

    // Check if selection collapsed
    if (selection.isCollapsed) {
      removeElements();
      return;
    }

    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();

    // Create floating trigger icon
    removeElements();

    triggerBtn = document.createElement('div');
    triggerBtn.id = 'linguaflow-trigger-btn';
    triggerBtn.innerText = 'LF';
    triggerBtn.title = 'Explain & Save with LinguaFlow';

    const top = rect.bottom + window.scrollY + 6;
    const left = Math.min(window.innerWidth - 40, rect.left + window.scrollX);

    triggerBtn.style.top = `${top}px`;
    triggerBtn.style.left = `${left}px`;

    triggerBtn.addEventListener('mousedown', (evt) => {
      evt.preventDefault();
      evt.stopPropagation();

      const sentence = extractContext(selection, selectedText);
      const sourceUrl = window.location.href;
      const sourceTitle = document.title || null;

      showExplanationPopup(rect, selectedText, sentence, sourceUrl, sourceTitle);
    });

    document.body.appendChild(triggerBtn);
  });

  // Click outside closes the popup
  document.addEventListener('mousedown', (e: MouseEvent) => {
    if (popupCard && !popupCard.contains(e.target as Node) && e.target !== triggerBtn) {
      removeElements();
    }
  });
}

export function showExplanationPopup(
  rect: DOMRect,
  selectedText: string,
  sentence: string,
  sourceUrl: string,
  sourceTitle: string | null,
  mediaMetadata?: MediaMetadataPayload | null,
) {
  if (triggerBtn) {
    triggerBtn.remove();
    triggerBtn = null;
  }

  popupCard = document.createElement('div');
  popupCard.id = 'linguaflow-popup-card';

  const top = rect.bottom + window.scrollY + 8;
  const left = Math.max(10, Math.min(window.innerWidth - 320, rect.left + window.scrollX - 20));

  popupCard.style.top = `${top}px`;
  popupCard.style.left = `${left}px`;

  popupCard.replaceChildren();
  const loadingBox = document.createElement('div');
  loadingBox.className = 'lf-loading-box';
  const spinner = document.createElement('div');
  spinner.className = 'lf-blue-spinner';
  const loadingText = document.createElement('span');
  loadingText.textContent = 'Explaining with LinguaFlow AI...';
  loadingBox.appendChild(spinner);
  loadingBox.appendChild(loadingText);
  popupCard.appendChild(loadingBox);

  document.body.appendChild(popupCard);

  // Request lookup from background worker
  safeSendRuntimeMessage(
    {
      action: 'LOOKUP_WORD',
      payload: {
        selectedText,
        contextText: sentence,
        sourceUrl,
      },
    },
    (res) => {
      if (!popupCard) return;

      popupCard.replaceChildren();

      if (!res || !res.success) {
        const errorMsg =
          res?.error === 'UNAUTHORIZED'
            ? 'Please open the extension icon to log in first.'
            : res?.error === EXTENSION_CONTEXT_INVALIDATED_ERROR
              ? EXTENSION_CONTEXT_INVALIDATED_MESSAGE
              : res?.error || 'AI Lookup failed. Please try again.';

        const header = document.createElement('div');
        header.className = 'lf-header';
        const title = document.createElement('span');
        title.className = 'lf-lemma-title';
        title.textContent = selectedText;
        const closeBtn = document.createElement('button');
        closeBtn.className = 'lf-close-btn';
        closeBtn.id = 'lf-close';
        closeBtn.textContent = '×';
        closeBtn.addEventListener('click', removeElements);
        header.appendChild(title);
        header.appendChild(closeBtn);

        const errorDiv = document.createElement('div');
        errorDiv.className = 'lf-error';
        errorDiv.textContent = errorMsg;

        popupCard.appendChild(header);
        popupCard.appendChild(errorDiv);
        return;
      }

      const { lemma, meaning, example, partOfSpeech } = res.data;

      // Header
      const header = document.createElement('div');
      header.className = 'lf-header';
      const title = document.createElement('span');
      title.className = 'lf-lemma-title';
      title.textContent = lemma;
      header.appendChild(title);

      if (partOfSpeech) {
        const posBadge = document.createElement('span');
        posBadge.className = 'lf-pos-badge';
        posBadge.textContent = partOfSpeech;
        header.appendChild(posBadge);
      }

      const closeBtn = document.createElement('button');
      closeBtn.className = 'lf-close-btn';
      closeBtn.id = 'lf-close';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', removeElements);
      header.appendChild(closeBtn);

      // Body
      const body = document.createElement('div');
      body.className = 'lf-body';
      const meaningDiv = document.createElement('div');
      meaningDiv.className = 'lf-meaning';
      meaningDiv.textContent = meaning;
      body.appendChild(meaningDiv);

      if (example) {
        const exampleDiv = document.createElement('div');
        exampleDiv.className = 'lf-example';
        exampleDiv.textContent = `"${example}"`;
        body.appendChild(exampleDiv);
      }

      // Footer
      const footer = document.createElement('div');
      footer.className = 'lf-footer';
      const saveBtn = document.createElement('button');
      saveBtn.id = 'lf-save-btn';
      saveBtn.className = 'lf-save-btn';
      saveBtn.textContent = 'Save to LinguaFlow';

      saveBtn.addEventListener('click', () => {
        saveBtn.disabled = true;
        saveBtn.replaceChildren();
        const spin = document.createElement('span');
        spin.className = 'lf-spinner';
        saveBtn.appendChild(spin);
        saveBtn.appendChild(document.createTextNode(' Saving...'));

        safeSendRuntimeMessage(
          {
            action: 'SAVE_OCCURRENCE',
            payload: {
              lemma,
              meaning,
              example,
              partOfSpeech,
              sentence,
              sourceUrl,
              sourceTitle,
              selectedText,
              mediaMetadata: mediaMetadata || null,
            },
          },
          (saveRes) => {
            if (saveRes && saveRes.success) {
              saveBtn.replaceChildren();
              saveBtn.textContent = 'Saved ✓';
              saveBtn.style.backgroundColor = '#10b981';
              setTimeout(() => {
                removeElements();
              }, 2000);
            } else {
              saveBtn.disabled = false;
              saveBtn.replaceChildren();
              saveBtn.textContent =
                saveRes?.error === EXTENSION_CONTEXT_INVALIDATED_ERROR
                  ? 'Refresh page (F5) to save'
                  : 'Save Failed. Retry?';
              saveBtn.style.backgroundColor = '#ef4444';
            }
          },
        );
      });

      footer.appendChild(saveBtn);

      popupCard.appendChild(header);
      popupCard.appendChild(body);
      popupCard.appendChild(footer);
    },
  );
}

/* ========================================================
   Phase 2: YouTube Subtitle Overlay & Video Interaction
   ======================================================== */

let ytCurrentVideoId: string | null = null;
let ytSegments: SubtitleSegment[] = [];
let ytActiveSegment: SubtitleSegment | null = null;
let ytTranscriptSource: 'none' | 'fallback' | 'backend' = 'none';
let ytSubtitlesMasked = false;
let ytStudyPanel: YouTubeStudyPanel | null = null;
let ytSubtitleSettings: SubtitleSettings = { ...DEFAULT_SUBTITLE_SETTINGS };
let ytSubtitleSettingsUnsubscribe: (() => void) | null = null;
let subtitleSettingsInitToken = 0;
let subtitleSettingsUpdateSeq = 0;
let lastRenderedSubtitle: { text: string; translation: string | null } | null = null;
let ytRafId: number | null = null;
let boundVideoEl: HTMLVideoElement | null = null;
let boundCCButtonEl: HTMLButtonElement | null = null;

function applySubtitleSettingsUpdate(nextSettings: SubtitleSettings) {
  subtitleSettingsUpdateSeq += 1;
  ytSubtitleSettings = nextSettings;
  if (typeof document === 'undefined') return;
  const container = document.getElementById('linguaflow-yt-subtitles');
  if (container) {
    applySubtitleSettingsToContainer(container, ytSubtitleSettings);
  }
  if (
    container ||
    ytSubtitlesMasked ||
    ytActiveSegment ||
    lastObservedCaptionText ||
    lastRenderedSubtitle
  ) {
    refreshSubtitleDisplay();
  }
}

export async function initSubtitleSettings(): Promise<SubtitleSettings> {
  const initToken = ++subtitleSettingsInitToken;
  const seqBeforeLoad = subtitleSettingsUpdateSeq;

  if (ytSubtitleSettingsUnsubscribe) {
    ytSubtitleSettingsUnsubscribe();
    ytSubtitleSettingsUnsubscribe = null;
  }

  ytSubtitleSettingsUnsubscribe = subscribeSubtitleSettings((nextSettings) => {
    applySubtitleSettingsUpdate(nextSettings);
  });

  const loaded = await loadSubtitleSettings();
  if (initToken !== subtitleSettingsInitToken || subtitleSettingsUpdateSeq !== seqBeforeLoad) {
    return ytSubtitleSettings;
  }
  applySubtitleSettingsUpdate(loaded);
  return loaded;
}

export function setSubtitlesMasked(masked: boolean) {
  if (ytSubtitlesMasked === masked) return;
  ytSubtitlesMasked = masked;
  refreshSubtitleDisplay();
}

function getOrCreateStudyPanel(): YouTubeStudyPanel {
  if (!ytStudyPanel) {
    ytStudyPanel = new YouTubeStudyPanel({
      getVideoElement: getYouTubeVideoElement,
      onMaskSubtitlesChange: (masked) => {
        setSubtitlesMasked(masked);
      },
      onSubtitleSettingsChange: (settings) => {
        applySubtitleSettingsUpdate(settings);
      },
    });
  }
  return ytStudyPanel;
}

function isYouTubeHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === 'youtube.com' || normalized.endsWith('.youtube.com');
}

export function isYouTubeWatchPage(href?: string): boolean {
  if (href) {
    try {
      const url = new URL(href);
      return isYouTubeHostname(url.hostname) && url.pathname.startsWith('/watch');
    } catch {
      return false;
    }
  }
  if (typeof window === 'undefined' || !window.location) return false;
  return (
    isYouTubeHostname(window.location.hostname) &&
    window.location.pathname.startsWith('/watch')
  );
}

export function getYouTubeVideoId(href?: string): string | null {
  if (href) {
    if (!isYouTubeWatchPage(href)) return null;
    try {
      const url = new URL(href);
      return url.searchParams.get('v');
    } catch {
      return null;
    }
  }
  if (!isYouTubeWatchPage()) return null;
  const params = new URLSearchParams(window.location.search);
  return params.get('v');
}

function getYouTubeVideoElement(): HTMLVideoElement | null {
  return document.querySelector('video.html5-main-video') || document.querySelector('video');
}

function ensureSubtitleContainer(): HTMLElement | null {
  let container = document.getElementById('linguaflow-yt-subtitles');
  if (container) {
    return container;
  }

  const player =
    document.getElementById('movie_player') ||
    document.querySelector('.html5-video-player') ||
    document.body;

  container = document.createElement('div');
  container.id = 'linguaflow-yt-subtitles';

  const primaryLine = document.createElement('div');
  primaryLine.className = 'lf-yt-sub-line lf-primary';
  container.appendChild(primaryLine);

  const secondaryLine = document.createElement('div');
  secondaryLine.className = 'lf-yt-sub-line lf-secondary';
  secondaryLine.style.display = 'none';
  container.appendChild(secondaryLine);

  const hotkeysHint = document.createElement('div');
  hotkeysHint.className = 'lf-yt-hotkeys-hint';

  const hotkeyItems: Array<[string, string]> = [
    ['[A]', ' -3s'],
    ['[S]', ' Repeat'],
    ['[D]', ' +3s'],
    ['[Space]', ' Pause'],
  ];

  hotkeyItems.forEach(([keyLabel, actionLabel]) => {
    const itemSpan = document.createElement('span');
    const keySpan = document.createElement('span');
    keySpan.className = 'lf-yt-hotkey';
    keySpan.textContent = keyLabel;
    itemSpan.appendChild(keySpan);
    itemSpan.appendChild(document.createTextNode(actionLabel));
    hotkeysHint.appendChild(itemSpan);
  });

  container.appendChild(hotkeysHint);

  player.appendChild(container);
  applySubtitleSettingsToContainer(container, ytSubtitleSettings);
  return container;
}

export function renderMaskedSubtitleOverlay() {
  const container = ensureSubtitleContainer();
  if (!container) return;

  const primaryLine = container.querySelector('.lf-yt-sub-line.lf-primary') as HTMLElement;
  const secondaryLine = container.querySelector('.lf-yt-sub-line.lf-secondary') as HTMLElement;

  // Idempotent guard: avoid mutating DOM if masked banner is already rendered
  if (
    container.style.display === 'flex' &&
    primaryLine?.querySelector('.lf-yt-masked-banner') &&
    (!primaryLine.style || primaryLine.style.display !== 'none')
  ) {
    return;
  }

  container.style.display = 'flex';
  if (secondaryLine) {
    secondaryLine.replaceChildren();
    secondaryLine.style.display = 'none';
  }
  if (!primaryLine) return;
  if (primaryLine.style) {
    primaryLine.style.display = '';
  }

  primaryLine.replaceChildren();
  const maskedWrap = document.createElement('span');
  maskedWrap.className = 'lf-yt-masked-banner';

  const msg = document.createElement('span');
  msg.textContent = 'Dictation Mode Active — Subtitles Hidden ';
  maskedWrap.appendChild(msg);

  const peekBtn = document.createElement('button');
  peekBtn.type = 'button';
  peekBtn.className = 'lf-yt-masked-peek-btn';
  peekBtn.textContent = 'Peek';
  peekBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    ytStudyPanel?.setPeekSubtitle(true);
  });
  maskedWrap.appendChild(peekBtn);

  primaryLine.appendChild(maskedWrap);
}

export function refreshSubtitleDisplay() {
  if (ytSubtitlesMasked) {
    renderMaskedSubtitleOverlay();
    return;
  }

  const hasCCButton =
    typeof document !== 'undefined' &&
    Boolean(document.querySelector('.ytp-subtitles-button'));

  if (hasCCButton && !isYouTubeCCEnabled()) {
    renderSubtitleText('');
    return;
  }

  if (ytActiveSegment) {
    renderSubtitleCue(ytActiveSegment);
  } else if (lastObservedCaptionText) {
    renderSubtitleText(lastObservedCaptionText);
  } else if (lastRenderedSubtitle) {
    renderSubtitleText(lastRenderedSubtitle.text, lastRenderedSubtitle.translation);
  } else {
    renderSubtitleText('');
  }
}

export function renderSubtitleText(text: string, translation: string | null = null) {
  const trimmedText = text ? text.trim() : '';
  const trimmedTranslation = translation ? translation.trim() : '';

  if (!trimmedText && !trimmedTranslation) {
    lastRenderedSubtitle = null;
  } else {
    lastRenderedSubtitle = {
      text,
      translation: trimmedTranslation || null,
    };
  }

  if (ytSubtitlesMasked) {
    renderMaskedSubtitleOverlay();
    return;
  }

  const container = ensureSubtitleContainer();
  if (!container) return;

  const primaryLine = container.querySelector('.lf-yt-sub-line.lf-primary') as HTMLElement;
  const secondaryLine = container.querySelector('.lf-yt-sub-line.lf-secondary') as HTMLElement;
  const mode = ytSubtitleSettings.displayMode;

  const hideAllLines = () => {
    container.style.display = 'none';
    if (primaryLine) {
      primaryLine.replaceChildren();
      if (primaryLine.style) {
        primaryLine.style.display = 'none';
      }
    }
    if (secondaryLine) {
      secondaryLine.replaceChildren();
      if (secondaryLine.style) {
        secondaryLine.style.display = 'none';
      }
    }
  };

  if (mode === 'off' || (!trimmedText && !trimmedTranslation)) {
    hideAllLines();
    return;
  }

  if (mode === 'translation_only') {
    if (primaryLine) {
      primaryLine.replaceChildren();
      if (primaryLine.style) {
        primaryLine.style.display = 'none';
      }
    }
    if (!trimmedTranslation) {
      container.style.display = 'none';
      if (secondaryLine) {
        secondaryLine.replaceChildren();
        if (secondaryLine.style) {
          secondaryLine.style.display = 'none';
        }
      }
      return;
    }
    container.style.display = 'flex';
    if (secondaryLine) {
      secondaryLine.textContent = trimmedTranslation;
      if (secondaryLine.style) {
        secondaryLine.style.display = 'block';
      }
    }
    return;
  }

  if (!trimmedText) {
    hideAllLines();
    return;
  }

  container.style.display = 'flex';
  if (primaryLine) {
    if (primaryLine.style) {
      primaryLine.style.display = '';
    }
    primaryLine.replaceChildren();

    const tokens = tokenizeSubtitleSentence(text);
    const video = getYouTubeVideoElement();

    tokens.forEach((token) => {
      if (token.isWord) {
        const span = document.createElement('span');
        span.className = 'lf-yt-word';
        span.textContent = token.text;

        span.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();

          if (video) {
            video.pause();
          }

          const rect = span.getBoundingClientRect();
          const videoId = getYouTubeVideoId();
          const videoTitle = document.title.replace(' - YouTube', '').trim();
          const timestampSeconds = video ? Math.floor(video.currentTime) : null;

          showExplanationPopup(
            rect,
            token.text,
            text,
            window.location.href,
            videoTitle,
            {
              provider: 'youtube',
              videoId,
              timestampSeconds,
              videoTitle,
            },
          );
        });

        primaryLine.appendChild(span);
      } else {
        primaryLine.appendChild(document.createTextNode(token.text));
      }
    });
  }

  if (secondaryLine) {
    if (mode === 'bilingual' && trimmedTranslation) {
      secondaryLine.textContent = trimmedTranslation;
      if (secondaryLine.style) {
        secondaryLine.style.display = 'block';
      }
    } else {
      secondaryLine.replaceChildren();
      if (secondaryLine.style) {
        secondaryLine.style.display = 'none';
      }
    }
  }
}

export function renderSubtitleCue(segment: SubtitleSegment | null) {
  if (!segment) {
    renderSubtitleText('');
  } else {
    renderSubtitleText(segment.text, segment.translation);
  }
}

let captionObserver: MutationObserver | null = null;
let lastObservedCaptionText: string = '';

function setupNativeCaptionObserver() {
  if (captionObserver) {
    captionObserver.disconnect();
  }

  const player =
    document.getElementById('movie_player') ||
    document.querySelector('.html5-video-player') ||
    document.body;

  captionObserver = new MutationObserver((mutations) => {
    // Ignore mutations inside LinguaFlow's own injected DOM to prevent self-trigger loops
    const hasExternalMutation = mutations.some((m) => {
      const targetEl =
        m.target.nodeType === 1 ? (m.target as Element) : m.target.parentElement;
      return !targetEl?.closest(
        '#linguaflow-yt-subtitles, #linguaflow-popup-card, #linguaflow-study-panel, #linguaflow-study-pill, #linguaflow-trigger-btn',
      );
    });
    if (!hasExternalMutation) return;

    if (ytSubtitlesMasked) {
      renderMaskedSubtitleOverlay();
      return;
    }

    // If YouTube CC is disabled, clear subtitle and do not show anything
    if (!isYouTubeCCEnabled()) {
      if (lastObservedCaptionText) {
        lastObservedCaptionText = '';
        renderSubtitleText('');
      }
      return;
    }

    // If backend segments are actively controlling cues, let them drive
    if (ytSegments.length > 0 && ytActiveSegment) return;

    const segments = document.querySelectorAll('.ytp-caption-segment');
    if (segments.length > 0) {
      const fullText = Array.from(segments)
        .map((s) => s.textContent || '')
        .join(' ')
        .trim();

      if (fullText && fullText !== lastObservedCaptionText) {
        lastObservedCaptionText = fullText;
        renderSubtitleText(fullText);
      }
    } else if (lastObservedCaptionText) {
      lastObservedCaptionText = '';
      renderSubtitleText('');
    }
  });

  captionObserver.observe(player, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}

export function isYouTubeCCEnabled(): boolean {
  if (typeof document === 'undefined') return false;
  const ccBtn = document.querySelector<HTMLButtonElement>('.ytp-subtitles-button');
  return ccBtn ? ccBtn.getAttribute('aria-pressed') === 'true' : false;
}

function onCCStateToggle() {
  setTimeout(() => {
    if (ytSubtitlesMasked) {
      renderMaskedSubtitleOverlay();
      return;
    }
    if (!isYouTubeCCEnabled()) {
      ytActiveSegment = null;
      renderSubtitleCue(null);
    } else {
      onTimeUpdate();
    }
  }, 60);
}

function tryExtractBrowserCaptionTracks(expectedVideoId: string) {
  try {
    for (const script of Array.from(document.scripts)) {
      const content = script.textContent || '';
      if (content.includes('captionTracks')) {
        const match = content.match(/"captionTracks":\s*(\[.+?\])/);
        if (match) {
          const tracks = JSON.parse(match[1]);
          if (Array.isArray(tracks) && tracks.length > 0) {
            const track =
              tracks.find((t: any) => t.languageCode === 'en' || t.languageCode?.startsWith('en')) ||
              tracks[0];
            if (track && track.baseUrl) {
              const url = track.baseUrl.includes('fmt=json3')
                ? track.baseUrl
                : `${track.baseUrl}&fmt=json3`;
              fetch(url)
                .then((r) => r.json())
                .then((json3) => {
                  if (ytCurrentVideoId !== expectedVideoId || ytTranscriptSource === 'backend') {
                    return;
                  }
                  if (json3.events && Array.isArray(json3.events)) {
                    let segIndex = 0;
                    const segments: SubtitleSegment[] = [];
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
                      segments.push({
                        index: segIndex++,
                        startSeconds,
                        endSeconds,
                        text,
                        translation: null,
                      });
                    }
                    if (
                      segments.length > 0 &&
                      ytCurrentVideoId === expectedVideoId
                    ) {
                      ytTranscriptSource = 'fallback';
                      ytSegments = segments;
                      ytStudyPanel?.setSegments(segments as TranscriptSegment[]);
                      onTimeUpdate();
                    }
                  }
                })
                .catch(() => {});
              return;
            }
          }
        }
      }
    }
  } catch {
    // Ignore extraction failure and rely on native caption observer
  }
}

let transcriptWatchdogTimer: ReturnType<typeof setTimeout> | null = null;

function clearTranscriptWatchdog() {
  if (transcriptWatchdogTimer !== null) {
    clearTimeout(transcriptWatchdogTimer);
    transcriptWatchdogTimer = null;
  }
}

export function fetchTranscriptForCurrentVideo() {
  const videoId = getYouTubeVideoId();
  if (!videoId || videoId === ytCurrentVideoId) return;

  stopSubtitleSyncLoop();
  clearTranscriptWatchdog();

  ytCurrentVideoId = videoId;
  ytSegments = [];
  ytActiveSegment = null;
  ytTranscriptSource = 'none';
  lastObservedCaptionText = '';
  lastRenderedSubtitle = null;

  const fallbackTitle = document.title.replace(' - YouTube', '').trim() || 'YouTube Video';
  const panel = getOrCreateStudyPanel();
  panel.resetForNavigation(videoId, fallbackTitle);

  let settled = false;
  const timerId = setTimeout(() => {
    if (settled || ytCurrentVideoId !== videoId || transcriptWatchdogTimer !== timerId) {
      return;
    }
    settled = true;
    transcriptWatchdogTimer = null;
    if (ytTranscriptSource !== 'none') {
      return;
    }

    panel.setTranscriptLoading(false);
    if (ytSegments.length === 0) {
      panel.setTranscriptError(
        'Transcript request timed out. Falling back to YouTube captions if available.',
      );
    }
    tryExtractBrowserCaptionTracks(videoId);
  }, 22000);
  transcriptWatchdogTimer = timerId;

  // Authoritative primary transcript source: POST /video/transcript via background.ts
  safeSendRuntimeMessage(
    {
      action: 'FETCH_VIDEO_TRANSCRIPT',
      payload: {
        videoUrl: window.location.href,
        language: 'en',
        translationLanguage: 'vi',
      },
    },
    (res) => {
      if (settled || ytCurrentVideoId !== videoId) return;
      settled = true;
      clearTranscriptWatchdog();

      if (res && res.success && Array.isArray(res.data?.segments) && res.data.segments.length > 0) {
        ytTranscriptSource = 'backend';
        ytSegments = res.data.segments;
        panel.setVideoData({
          videoId,
          videoTitle: res.data.videoTitle || fallbackTitle,
          segments: res.data.segments as TranscriptSegment[],
          isLoading: false,
          authRequired: false,
          errorMessage: null,
        });
        onTimeUpdate();
      } else {
        panel.setTranscriptLoading(false);
        const isUnauthorized =
          res?.error === 'UNAUTHORIZED' || res?.code === 'UNAUTHORIZED';
        if (isUnauthorized) {
          panel.setAuthRequired(true);
        } else if (ytSegments.length === 0) {
          panel.setTranscriptError(
            res?.error === EXTENSION_CONTEXT_INVALIDATED_ERROR
              ? EXTENSION_CONTEXT_INVALIDATED_MESSAGE
              : res?.error || 'Could not load transcript from LinguaFlow backend.',
          );
        }
        // Fallback to browser caption tracks if backend transcript unavailable
        tryExtractBrowserCaptionTracks(videoId);
      }
    },
  );
}

export function stopSubtitleSyncLoop() {
  if (ytRafId !== null) {
    if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(ytRafId);
    }
    ytRafId = null;
  }
}

function tickSubtitleSyncLoop() {
  ytRafId = null;
  const video = getYouTubeVideoElement();
  if (!video || video.paused || video.ended) {
    return;
  }

  onTimeUpdate();

  if (!video.paused && !video.ended && typeof requestAnimationFrame === 'function') {
    ytRafId = requestAnimationFrame(tickSubtitleSyncLoop);
  }
}

export function startSubtitleSyncLoop() {
  if (ytRafId !== null || typeof requestAnimationFrame !== 'function') {
    return;
  }
  const video = getYouTubeVideoElement();
  if (!video || video.paused || video.ended) {
    return;
  }
  ytRafId = requestAnimationFrame(tickSubtitleSyncLoop);
}

export function detachYouTubeVideoListeners() {
  if (boundVideoEl) {
    boundVideoEl.removeEventListener('timeupdate', onTimeUpdate);
    boundVideoEl.removeEventListener('play', startSubtitleSyncLoop);
    boundVideoEl.removeEventListener('pause', stopSubtitleSyncLoop);
    boundVideoEl.removeEventListener('ended', stopSubtitleSyncLoop);
    boundVideoEl = null;
  }
  if (boundCCButtonEl) {
    boundCCButtonEl.removeEventListener('click', onCCStateToggle);
    boundCCButtonEl = null;
  }
}

export function resetYouTubeStudyState() {
  stopSubtitleSyncLoop();
  clearTranscriptWatchdog();
  detachYouTubeVideoListeners();

  ytCurrentVideoId = null;
  ytSegments = [];
  ytActiveSegment = null;
  ytTranscriptSource = 'none';
  ytSubtitlesMasked = false;
  lastObservedCaptionText = '';
  lastRenderedSubtitle = null;

  if (captionObserver) {
    captionObserver.disconnect();
    captionObserver = null;
  }

  const subEl = document.getElementById('linguaflow-yt-subtitles');
  if (subEl) {
    subEl.style.display = 'none';
    subEl.querySelector('.lf-yt-sub-line.lf-primary')?.replaceChildren();
    subEl.querySelector('.lf-yt-sub-line.lf-secondary')?.replaceChildren();
  }

  if (ytStudyPanel) {
    ytStudyPanel.destroy();
    ytStudyPanel = null;
  }
}

export function setupYouTubeVideoListeners() {
  detachYouTubeVideoListeners();

  const video = getYouTubeVideoElement();
  if (video) {
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('play', startSubtitleSyncLoop);
    video.addEventListener('pause', stopSubtitleSyncLoop);
    video.addEventListener('ended', stopSubtitleSyncLoop);
    boundVideoEl = video;

    if (!video.paused && !video.ended) {
      startSubtitleSyncLoop();
    }
  }

  const ccBtn = document.querySelector<HTMLButtonElement>('.ytp-subtitles-button');
  if (ccBtn) {
    ccBtn.addEventListener('click', onCCStateToggle);
    boundCCButtonEl = ccBtn;
  }

  if (video) {
    setupNativeCaptionObserver();
    document.getElementById('lf-yt-cc-prompt')?.remove();
  }
}

export function onTimeUpdate() {
  const video = getYouTubeVideoElement();
  if (!video) return;

  const currentTime = video.currentTime;
  ytStudyPanel?.onVideoTimeUpdate(currentTime);

  if (ytSubtitlesMasked) {
    if (ytSegments.length > 0) {
      const idx = findActiveCueIndex(ytSegments, currentTime);
      ytActiveSegment = idx !== -1 ? ytSegments[idx] : null;
    }
    const existingSubContainer = document.getElementById('linguaflow-yt-subtitles');
    if (
      !existingSubContainer ||
      existingSubContainer.style.display !== 'flex' ||
      !existingSubContainer.querySelector('.lf-yt-masked-banner')
    ) {
      renderMaskedSubtitleOverlay();
    }
    return;
  }

  // Respect YouTube native CC state: only display subtitles when CC is enabled
  if (!isYouTubeCCEnabled()) {
    if (ytActiveSegment !== null) {
      ytActiveSegment = null;
      renderSubtitleCue(null);
    }
    return;
  }

  if (ytSegments.length === 0) return;

  const idx = findActiveCueIndex(ytSegments, currentTime);
  const currentSegment = idx !== -1 ? ytSegments[idx] : null;

  if (currentSegment !== ytActiveSegment) {
    ytActiveSegment = currentSegment;
    renderSubtitleCue(ytActiveSegment);
  }
}

// Hotkey shortcuts (FR-VIDEO-002)
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable ||
        Boolean(target.closest('#linguaflow-study-panel')) ||
        Boolean(target.closest('#linguaflow-study-pill')))
    ) {
      return;
    }

    if (!isYouTubeWatchPage()) return;
    const video = getYouTubeVideoElement();
    if (!video) return;

    const key = e.key.toLowerCase();

    if (key === 'c') {
      onCCStateToggle();
    } else if (key === 'a') {
      // Rewind 3 seconds
      e.preventDefault();
      video.currentTime = Math.max(0, video.currentTime - 3);
    } else if (key === 'd') {
      // Forward 3 seconds
      e.preventDefault();
      video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 3);
    } else if (key === 's') {
      // Replay current sentence / cue
      e.preventDefault();
      if (ytActiveSegment) {
        video.currentTime = ytActiveSegment.startSeconds;
      } else {
        video.currentTime = Math.max(0, video.currentTime - 3);
      }
      if (video.paused) {
        video.play().catch(() => {});
      }
    } else if (e.key === ' ' && target === document.body) {
      // Space play/pause toggle when not focused on an interactive element
      e.preventDefault();
      if (video.paused) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
    }
  });
}

let routeCheckTimer: ReturnType<typeof setInterval> | null = null;

// Periodic check for YouTube SPA navigation & CC state
export function handleYouTubeRouteCheck() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  if (!isExtensionContextValid()) {
    if (routeCheckTimer !== null) {
      clearInterval(routeCheckTimer);
      routeCheckTimer = null;
    }
    stopSubtitleSyncLoop();
    return;
  }

  if (isYouTubeWatchPage()) {
    const videoId = getYouTubeVideoId();
    if (videoId && videoId !== ytCurrentVideoId) {
      fetchTranscriptForCurrentVideo();
      setupYouTubeVideoListeners();
    } else {
      ytStudyPanel?.mountOrUpdateDock();
      document.getElementById('lf-yt-cc-prompt')?.remove();
      if (!captionObserver) {
        setupNativeCaptionObserver();
      }
      if (
        getYouTubeVideoElement() !== boundVideoEl ||
        document.querySelector<HTMLButtonElement>('.ytp-subtitles-button') !== boundCCButtonEl
      ) {
        setupYouTubeVideoListeners();
      }
    }
  } else if (ytCurrentVideoId !== null || ytStudyPanel) {
    resetYouTubeStudyState();
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('yt-navigate-finish', () => {
    handleYouTubeRouteCheck();
  });

  if (isYouTubeWatchPage()) {
    handleYouTubeRouteCheck();
  }

  routeCheckTimer = setInterval(handleYouTubeRouteCheck, 1000);
}

if (typeof document !== 'undefined') {
  void initSubtitleSettings();
}
