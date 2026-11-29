import {
  blobToDataUrl,
  checkKeywordMatch,
  computeDictationAccuracy,
  computeFullSentenceDiff,
  findActiveCueIndex,
  formatTime,
  FullSentenceDiffResult,
  getKeywordBlanks,
  ShadowingEvaluationResult,
  TranscriptSegment,
} from './study-logic.js';
import {
  MicRecorderError,
  MicRecordingHandle,
  playRecordedBlob,
  startMicRecording,
  stopPlayback,
} from './audio-recorder.js';
import {
  DEFAULT_SUBTITLE_SETTINGS,
  loadSubtitleSettings,
  resetSubtitleSettings,
  sanitizeSubtitleSettings,
  saveSubtitleSettings,
  subscribeSubtitleSettings,
  type SubtitleDisplayMode,
  type SubtitleSettings,
} from './subtitle-settings.js';
import {
  EXTENSION_CONTEXT_INVALIDATED_ERROR,
  EXTENSION_CONTEXT_INVALIDATED_MESSAGE,
  safeSendRuntimeMessage,
} from './runtime-bridge.js';

export type StudyTab = 'script' | 'dictation' | 'shadowing';
export type DictationMode = 'keywords' | 'full';

export interface StudyPanelConfig {
  getVideoElement: () => HTMLVideoElement | null;
  onMaskSubtitlesChange: (masked: boolean) => void;
  onSubtitleSettingsChange?: (settings: SubtitleSettings) => void;
}

export interface StudyVideoPayload {
  videoId: string;
  videoTitle: string;
  segments: TranscriptSegment[];
  isLoading?: boolean;
  authRequired?: boolean;
  errorMessage?: string | null;
}

function isolateKeyboardEvents(el: HTMLElement): void {
  const stop = (e: KeyboardEvent) => {
    e.stopPropagation();
  };
  el.addEventListener('keydown', stop);
  el.addEventListener('keyup', stop);
  el.addEventListener('keypress', stop);
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  textContent?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (textContent !== undefined) node.textContent = textContent;
  return node;
}

export class YouTubeStudyPanel {
  private readonly getVideoElement: () => HTMLVideoElement | null;
  private readonly onMaskSubtitlesChange: (masked: boolean) => void;
  private readonly onSubtitleSettingsChange?: (settings: SubtitleSettings) => void;

  private panelEl: HTMLElement | null = null;
  private pillEl: HTMLElement | null = null;
  private bodyContainer: HTMLElement | null = null;
  private titleEl: HTMLElement | null = null;
  private authBannerEl: HTMLElement | null = null;
  private scriptListEl: HTMLElement | null = null;
  private settingsBtnEl: HTMLButtonElement | null = null;
  private tabButtons: Record<StudyTab, HTMLButtonElement | null> = {
    script: null,
    dictation: null,
    shadowing: null,
  };

  // Video & Navigation state
  private videoId: string | null = null;
  private videoTitle = 'YouTube Video';
  private segments: TranscriptSegment[] = [];
  private isTranscriptLoading = false;
  private transcriptError: string | null = null;
  private authRequired = false;

  // UI & Navigation state
  private isCollapsed = false;
  private isSettingsOpen = false;
  private isDestroyed = false;
  private activeTab: StudyTab = 'script';
  private currentCueIndex = 0;
  private playbackSpeed = 1.0;

  // Subtitle Settings state
  private subtitleSettings: SubtitleSettings = { ...DEFAULT_SUBTITLE_SETTINGS };
  private subtitleSettingsSeq = 0;
  private pendingSettingsWrites = 0;
  private subtitleSettingsSyncInitialized = false;
  private subtitleSettingsUnsubscribe: (() => void) | null = null;
  private settingsControls: {
    displayMode: HTMLSelectElement;
    primaryFontSize: HTMLInputElement;
    primaryFontSizeValue: HTMLElement;
    secondaryFontSize: HTMLInputElement;
    secondaryFontSizeValue: HTMLElement;
    primaryColor: HTMLInputElement;
    primaryColorValue: HTMLElement;
    secondaryColor: HTMLInputElement;
    secondaryColorValue: HTMLElement;
    bgOpacity: HTMLInputElement;
    bgOpacityValue: HTMLElement;
    bottomOffset: HTMLInputElement;
    bottomOffsetValue: HTMLElement;
    maxWidth: HTMLInputElement;
    maxWidthValue: HTMLElement;
  } | null = null;

  // Script tab state
  private scriptSearch = '';
  private autoScroll = true;

  // Dictation tab state
  private dictationMode: DictationMode = 'keywords';
  private dictationLoopEnabled = true;
  private peekSubtitle = false;
  private filledBlankIndices: number[] = [];
  private activeBlankIndex = 0;
  private dictationInputValue = '';
  private dictationRevealed = false;
  private dictationFeedback: { type: 'success' | 'error'; message: string } | null = null;
  private submittedFullDiff: FullSentenceDiffResult | null = null;
  private dictationCompletedIndices: number[] = [];
  private dictationMistakes = 0;
  private dictationSessionStartMs: number | null = null;
  private isSavingDictation = false;
  private dictationSaveStatus: { type: 'success' | 'error'; message: string } | null = null;
  private dictationLoopTimer: ReturnType<typeof setInterval> | null = null;
  private autoAdvanceTimer: ReturnType<typeof setTimeout> | null = null;

  // Shadowing tab state
  private autoPauseShadowing = true;
  private isSmartShadowActive = false;
  private isCountdown = false;
  private countdownNumber = 3;
  private isRecording = false;
  private isEvaluatingSpeech = false;
  private shadowingError: string | null = null;
  private recordedBlob: Blob | null = null;
  private shadowingEvaluation: ShadowingEvaluationResult | null = null;
  private selectedPhonemeDetail: { word: string; feedback: string } | null = null;
  private isPlayingMine = false;

  private micHandle: MicRecordingHandle | null = null;
  private recordingEpoch = 0;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private cueMonitorTimer: ReturnType<typeof setInterval> | null = null;
  private cueSafetyTimeout: ReturnType<typeof setTimeout> | null = null;

  constructor(config: StudyPanelConfig) {
    this.getVideoElement = config.getVideoElement;
    this.onMaskSubtitlesChange = config.onMaskSubtitlesChange;
    this.onSubtitleSettingsChange = config.onSubtitleSettingsChange;
    this.ensureSubtitleSettingsSync();
  }

  public mountOrUpdateDock(): void {
    if (typeof document === 'undefined') return;

    this.ensureSubtitleSettingsSync();
    this.ensurePillElement();
    this.ensurePanelElement();
    this.attachPanelToBestDock();
    this.updateVisibilityAndMask();
  }

  public resetForNavigation(videoId: string | null, videoTitle: string): void {
    this.cleanupTimersAndMedia();

    this.videoId = videoId;
    this.videoTitle = videoTitle || 'YouTube Video';
    this.segments = [];
    this.isTranscriptLoading = Boolean(videoId);
    this.transcriptError = null;
    this.authRequired = false;

    this.currentCueIndex = 0;
    this.scriptSearch = '';
    this.resetDictationCueState();
    this.dictationCompletedIndices = [];
    this.dictationMistakes = 0;
    this.dictationSessionStartMs = null;
    this.dictationSaveStatus = null;
    this.peekSubtitle = false;

    this.recordedBlob = null;
    this.shadowingEvaluation = null;
    this.shadowingError = null;
    this.selectedPhonemeDetail = null;

    this.mountOrUpdateDock();
    this.renderHeaderAndBanner();
    this.renderActiveTab();
    this.updateVisibilityAndMask();
  }

  public setVideoData(payload: StudyVideoPayload): void {
    const isNewVideo = payload.videoId !== this.videoId;
    this.videoId = payload.videoId;
    this.videoTitle = payload.videoTitle || 'YouTube Video';
    this.segments = payload.segments || [];
    if (payload.isLoading !== undefined) {
      this.isTranscriptLoading = payload.isLoading;
    }
    if (payload.authRequired !== undefined) {
      this.authRequired = payload.authRequired;
    }
    if (payload.errorMessage !== undefined) {
      this.transcriptError = payload.errorMessage;
    }

    if (isNewVideo) {
      this.currentCueIndex = 0;
      this.resetDictationCueState();
      this.dictationCompletedIndices = [];
      this.dictationMistakes = 0;
      this.dictationSaveStatus = null;
      this.recordedBlob = null;
      this.shadowingEvaluation = null;
      this.shadowingError = null;
    } else if (this.currentCueIndex >= this.segments.length) {
      this.currentCueIndex = 0;
    }

    this.mountOrUpdateDock();
    this.renderHeaderAndBanner();
    this.renderActiveTab();
  }

  public setSegments(segments: TranscriptSegment[]): void {
    this.segments = segments;
    this.isTranscriptLoading = false;
    this.transcriptError = null;
    if (this.currentCueIndex >= this.segments.length) {
      this.currentCueIndex = 0;
    }
    this.renderHeaderAndBanner();
    this.renderActiveTab();
  }

  public setTranscriptLoading(loading: boolean): void {
    this.isTranscriptLoading = loading;
    this.renderActiveTab();
  }

  public setAuthRequired(required: boolean): void {
    this.authRequired = required;
    this.renderHeaderAndBanner();
  }

  public setTranscriptError(message: string | null): void {
    this.transcriptError = message;
    this.renderActiveTab();
  }

  public setPeekSubtitle(peeking: boolean): void {
    if (this.peekSubtitle === peeking) return;
    this.peekSubtitle = peeking;
    this.updateVisibilityAndMask();
    if (this.activeTab === 'dictation') {
      this.renderActiveTab();
    }
  }

  public onVideoTimeUpdate(currentTime: number): void {
    if (this.activeTab !== 'script' || this.segments.length === 0) {
      return;
    }

    const idx = findActiveCueIndex(this.segments, currentTime);
    if (idx !== -1 && idx !== this.currentCueIndex) {
      this.currentCueIndex = idx;
      this.updateScriptActiveHighlight();
    }
  }

  public destroy(): void {
    this.isDestroyed = true;
    if (this.subtitleSettingsUnsubscribe) {
      this.subtitleSettingsUnsubscribe();
      this.subtitleSettingsUnsubscribe = null;
    }
    this.subtitleSettingsSyncInitialized = false;
    this.settingsControls = null;
    this.settingsBtnEl = null;
    this.cleanupTimersAndMedia();
    this.onMaskSubtitlesChange(false);
    this.panelEl?.remove();
    this.pillEl?.remove();
    this.panelEl = null;
    this.pillEl = null;
  }

  private cleanupTimersAndMedia(): void {
    this.recordingEpoch += 1;
    if (this.dictationLoopTimer) {
      clearInterval(this.dictationLoopTimer);
      this.dictationLoopTimer = null;
    }
    if (this.autoAdvanceTimer) {
      clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    if (this.cueMonitorTimer) {
      clearInterval(this.cueMonitorTimer);
      this.cueMonitorTimer = null;
    }
    if (this.cueSafetyTimeout) {
      clearTimeout(this.cueSafetyTimeout);
      this.cueSafetyTimeout = null;
    }
    if (this.micHandle) {
      this.micHandle.cancel();
      this.micHandle = null;
    }
    stopPlayback();

    this.isSmartShadowActive = false;
    this.isCountdown = false;
    this.isRecording = false;
    this.isEvaluatingSpeech = false;
    this.isPlayingMine = false;
  }

  private getActiveCue(): TranscriptSegment | null {
    if (this.segments.length === 0) return null;
    return this.segments[this.currentCueIndex] || this.segments[0] || null;
  }

  private ensurePillElement(): void {
    const existing = document.getElementById('linguaflow-study-pill');
    if (existing) {
      this.pillEl = existing;
      return;
    }

    const pill = el('button', 'lf-study-pill');
    pill.id = 'linguaflow-study-pill';
    pill.type = 'button';
    isolateKeyboardEvents(pill);

    const badge = el('span', 'lf-study-pill-badge', 'LF');
    const label = el('span', 'lf-study-pill-label', 'LinguaFlow Study');
    pill.appendChild(badge);
    pill.appendChild(label);

    pill.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.isCollapsed = !this.isCollapsed;
      this.updateVisibilityAndMask();
      if (!this.isCollapsed) {
        this.mountOrUpdateDock();
        this.renderActiveTab();
      }
    });

    document.body.appendChild(pill);
    this.pillEl = pill;
  }

  private ensurePanelElement(): void {
    if (this.panelEl && document.body.contains(this.panelEl)) {
      return;
    }

    const existing = document.getElementById('linguaflow-study-panel');
    if (existing) {
      existing.remove();
    }

    const panel = el('aside', 'lf-study-panel');
    panel.id = 'linguaflow-study-panel';
    isolateKeyboardEvents(panel);

    // Header
    const header = el('div', 'lf-sp-header');
    const titleWrap = el('div', 'lf-sp-title-wrap');
    const brand = el('span', 'lf-sp-brand', 'LinguaFlow');
    const videoTitle = el('div', 'lf-sp-video-title', this.videoTitle);
    titleWrap.appendChild(brand);
    titleWrap.appendChild(videoTitle);
    this.titleEl = videoTitle;

    const headerActions = el('div', 'lf-sp-header-actions');

    const settingsBtn = el('button', 'lf-sp-icon-btn lf-sp-settings-btn', '⚙');
    settingsBtn.type = 'button';
    settingsBtn.title = 'Subtitle Settings';
    if (typeof settingsBtn.setAttribute === 'function') {
      settingsBtn.setAttribute('aria-label', 'Subtitle Settings');
      settingsBtn.setAttribute('aria-pressed', this.isSettingsOpen ? 'true' : 'false');
    }
    isolateKeyboardEvents(settingsBtn);
    settingsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.toggleSettingsView();
    });
    this.settingsBtnEl = settingsBtn;

    const collapseBtn = el('button', 'lf-sp-icon-btn', 'Collapse');
    collapseBtn.type = 'button';
    collapseBtn.title = 'Collapse LinguaFlow Study Panel';
    collapseBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.isCollapsed = true;
      this.updateVisibilityAndMask();
    });

    headerActions.appendChild(settingsBtn);
    headerActions.appendChild(collapseBtn);

    header.appendChild(titleWrap);
    header.appendChild(headerActions);
    panel.appendChild(header);

    // Auth Banner
    const authBanner = el('div', 'lf-sp-auth-banner');
    authBanner.style.display = 'none';
    const authText = el(
      'span',
      undefined,
      'Log in via LinguaFlow extension popup to save sessions & evaluate speech.',
    );
    const dismissAuthBtn = el('button', 'lf-sp-auth-dismiss', '×');
    dismissAuthBtn.type = 'button';
    dismissAuthBtn.title = 'Dismiss';
    dismissAuthBtn.addEventListener('click', () => {
      this.authRequired = false;
      this.renderHeaderAndBanner();
    });
    authBanner.appendChild(authText);
    authBanner.appendChild(dismissAuthBtn);
    panel.appendChild(authBanner);
    this.authBannerEl = authBanner;

    // Tabs Bar
    const tabsBar = el('div', 'lf-sp-tabs');
    const tabDefs: { id: StudyTab; label: string }[] = [
      { id: 'script', label: 'Script' },
      { id: 'dictation', label: 'Dictation' },
      { id: 'shadowing', label: 'Shadowing' },
    ];

    tabDefs.forEach(({ id, label }) => {
      const btn = el('button', 'lf-sp-tab-btn', label);
      btn.type = 'button';
      btn.dataset.tab = id;
      btn.addEventListener('click', () => this.switchTab(id));
      tabsBar.appendChild(btn);
      this.tabButtons[id] = btn;
    });
    panel.appendChild(tabsBar);

    // Body container
    const body = el('div', 'lf-sp-body');
    panel.appendChild(body);
    this.bodyContainer = body;

    this.panelEl = panel;
    this.renderHeaderAndBanner();
    this.renderActiveTab();
  }

  private attachPanelToBestDock(): void {
    if (!this.panelEl) return;

    const secondaryInner = document.getElementById('secondary-inner');
    const isSecondaryVisible =
      secondaryInner &&
      secondaryInner.offsetParent !== null &&
      secondaryInner.getBoundingClientRect().width > 120;

    if (isSecondaryVisible && secondaryInner) {
      this.panelEl.classList.remove('lf-panel-floating');
      if (this.panelEl.parentElement !== secondaryInner || secondaryInner.firstChild !== this.panelEl) {
        secondaryInner.prepend(this.panelEl);
      }
    } else {
      this.panelEl.classList.add('lf-panel-floating');
      if (this.panelEl.parentElement !== document.body) {
        document.body.appendChild(this.panelEl);
      }
    }
  }

  private switchTab(tab: StudyTab): void {
    if (this.activeTab === tab && !this.isSettingsOpen) return;

    this.isSettingsOpen = false;
    if (this.activeTab === tab) {
      this.renderHeaderAndBanner();
      this.renderActiveTab();
      return;
    }

    this.recordingEpoch += 1;

    // Stop active recording/timers from previous tab
    if (this.activeTab === 'shadowing') {
      this.cancelShadowingFlow();
    }
    if (this.autoAdvanceTimer) {
      clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }

    this.activeTab = tab;
    if (tab === 'dictation' && this.dictationSessionStartMs === null) {
      this.dictationSessionStartMs = Date.now();
    }

    this.syncDictationLoopTimer();
    this.updateVisibilityAndMask();
    this.renderHeaderAndBanner();
    this.renderActiveTab();
  }

  private updateVisibilityAndMask(): void {
    if (this.panelEl) {
      this.panelEl.style.display = this.isCollapsed ? 'none' : 'flex';
    }
    if (this.pillEl) {
      this.pillEl.classList.toggle('lf-pill-active', !this.isCollapsed);
    }

    const shouldMask =
      !this.isCollapsed && this.activeTab === 'dictation' && !this.peekSubtitle;
    this.onMaskSubtitlesChange(shouldMask);
    this.syncDictationLoopTimer();
  }

  private renderHeaderAndBanner(): void {
    if (this.titleEl) {
      this.titleEl.textContent = this.videoTitle || 'YouTube Video';
    }
    if (this.authBannerEl) {
      this.authBannerEl.style.display = this.authRequired ? 'flex' : 'none';
    }
    if (this.settingsBtnEl) {
      this.settingsBtnEl.classList.toggle('lf-btn-active', this.isSettingsOpen);
      if (typeof this.settingsBtnEl.setAttribute === 'function') {
        this.settingsBtnEl.setAttribute('aria-pressed', this.isSettingsOpen ? 'true' : 'false');
      }
    }
    (['script', 'dictation', 'shadowing'] as StudyTab[]).forEach((tabId) => {
      const btn = this.tabButtons[tabId];
      if (btn) {
        btn.classList.toggle('lf-tab-active', this.activeTab === tabId);
      }
    });
  }

  private renderActiveTab(): void {
    if (!this.bodyContainer) return;
    const wasDictationInputFocused =
      typeof document !== 'undefined' &&
      Boolean(document.activeElement?.classList?.contains('lf-dictation-input'));

    this.bodyContainer.replaceChildren();
    this.scriptListEl = null;
    this.settingsControls = null;

    if (this.isSettingsOpen) {
      this.renderSettingsView(this.bodyContainer);
      return;
    }

    if (this.activeTab === 'script') {
      this.renderScriptTab(this.bodyContainer);
    } else if (this.activeTab === 'dictation') {
      this.renderDictationTab(this.bodyContainer, wasDictationInputFocused);
    } else {
      this.renderShadowingTab(this.bodyContainer);
    }
  }

  /* ========================================================
     TAB 1: SCRIPT (WATCH)
     ======================================================== */

  private renderScriptTab(root: HTMLElement): void {
    const controlsRow = el('div', 'lf-sp-row lf-sp-search-row');

    const searchInput = el('input', 'lf-sp-input');
    searchInput.type = 'text';
    searchInput.placeholder = 'Search transcript...';
    searchInput.value = this.scriptSearch;
    isolateKeyboardEvents(searchInput);
    searchInput.addEventListener('input', () => {
      this.scriptSearch = searchInput.value;
      this.renderScriptCueList();
    });

    const autoScrollLabel = el('label', 'lf-sp-toggle-label');
    const autoScrollCheck = el('input');
    autoScrollCheck.type = 'checkbox';
    autoScrollCheck.checked = this.autoScroll;
    isolateKeyboardEvents(autoScrollCheck);
    autoScrollCheck.addEventListener('change', () => {
      this.autoScroll = autoScrollCheck.checked;
    });
    autoScrollLabel.appendChild(autoScrollCheck);
    autoScrollLabel.appendChild(document.createTextNode('Auto-scroll'));

    controlsRow.appendChild(searchInput);
    controlsRow.appendChild(autoScrollLabel);
    root.appendChild(controlsRow);

    const listEl = el('div', 'lf-sp-cue-list');
    this.scriptListEl = listEl;
    root.appendChild(listEl);

    this.renderScriptCueList();
  }

  private renderScriptCueList(): void {
    if (!this.scriptListEl) return;
    this.scriptListEl.replaceChildren();

    if (this.isTranscriptLoading && this.segments.length === 0) {
      const loading = el('div', 'lf-sp-empty-state');
      const spin = el('div', 'lf-blue-spinner');
      const msg = el('span', undefined, 'Loading transcript...');
      loading.appendChild(spin);
      loading.appendChild(msg);
      this.scriptListEl.appendChild(loading);
      return;
    }

    if (this.segments.length === 0) {
      const empty = el(
        'div',
        'lf-sp-empty-state',
        this.transcriptError ||
          'No transcript cues loaded yet. Turn on YouTube CC or log in via the LinguaFlow popup.',
      );
      this.scriptListEl.appendChild(empty);
      return;
    }

    const query = this.scriptSearch.trim().toLowerCase();
    const filtered = this.segments.filter(
      (s) =>
        !query ||
        s.text.toLowerCase().includes(query) ||
        (s.translation && s.translation.toLowerCase().includes(query)),
    );

    if (filtered.length === 0) {
      this.scriptListEl.appendChild(
        el('div', 'lf-sp-empty-state', 'No matching transcript cues found.'),
      );
      return;
    }

    filtered.forEach((seg) => {
      const isActive = seg.index === this.currentCueIndex;
      const row = el('div', `lf-sp-cue-row${isActive ? ' lf-cue-active' : ''}`);
      row.dataset.cueIndex = String(seg.index);

      const meta = el('div', 'lf-sp-cue-meta');
      const timeBadge = el(
        'span',
        'lf-sp-time-badge',
        `${formatTime(seg.startSeconds)} - ${formatTime(seg.endSeconds)}`,
      );
      meta.appendChild(timeBadge);

      if (isActive) {
        meta.appendChild(el('span', 'lf-sp-active-pill', 'Active'));
      }

      const textEl = el('div', 'lf-sp-cue-text', seg.text);
      row.appendChild(meta);
      row.appendChild(textEl);

      if (seg.translation) {
        row.appendChild(el('div', 'lf-sp-cue-translation', seg.translation));
      }

      row.addEventListener('click', () => {
        this.jumpToCue(seg.index, true);
      });

      this.scriptListEl!.appendChild(row);
    });
  }

  private updateScriptActiveHighlight(): void {
    if (!this.scriptListEl) return;
    const rows = this.scriptListEl.querySelectorAll<HTMLElement>('.lf-sp-cue-row');
    let activeEl: HTMLElement | null = null;

    rows.forEach((row) => {
      const idx = Number(row.dataset.cueIndex);
      const isActive = idx === this.currentCueIndex;
      row.classList.toggle('lf-cue-active', isActive);

      const meta = row.querySelector('.lf-sp-cue-meta');
      const existingPill = row.querySelector('.lf-sp-active-pill');
      if (isActive && !existingPill && meta) {
        meta.appendChild(el('span', 'lf-sp-active-pill', 'Active'));
      } else if (!isActive && existingPill) {
        existingPill.remove();
      }

      if (isActive) {
        activeEl = row;
      }
    });

    if (this.autoScroll && activeEl) {
      this.scrollCueRowIntoListView(activeEl);
    }
  }

  private scrollCueRowIntoListView(activeRow: HTMLElement): void {
    if (!this.scriptListEl) return;
    const container = this.scriptListEl;
    const containerRect = container.getBoundingClientRect();
    const rowRect = activeRow.getBoundingClientRect();
    const buffer = 20;

    if (rowRect.top < containerRect.top + buffer || rowRect.bottom > containerRect.bottom - buffer) {
      const relativeTop = rowRect.top - containerRect.top + container.scrollTop;
      const targetTop = Math.max(
        0,
        relativeTop - container.clientHeight / 2 + activeRow.offsetHeight / 2,
      );
      if (typeof container.scrollTo === 'function') {
        container.scrollTo({ top: targetTop, behavior: 'smooth' });
      } else {
        container.scrollTop = targetTop;
      }
    }
  }

  /* ========================================================
     TAB 2: DICTATION (LUYỆN NGHE)
     ======================================================== */

  private syncDictationLoopTimer(): void {
    const shouldRun =
      !this.isCollapsed && this.activeTab === 'dictation' && this.dictationLoopEnabled;

    if (!shouldRun) {
      if (this.dictationLoopTimer) {
        clearInterval(this.dictationLoopTimer);
        this.dictationLoopTimer = null;
      }
      return;
    }

    if (this.dictationLoopTimer) return;

    this.dictationLoopTimer = setInterval(() => {
      const video = this.getVideoElement();
      const cue = this.getActiveCue();
      if (!video || !cue || video.paused) return;
      if (cue.endSeconds <= cue.startSeconds + 0.05) return;

      if (video.currentTime >= cue.endSeconds || video.currentTime < cue.startSeconds - 0.15) {
        video.currentTime = cue.startSeconds;
      }
    }, 50);
  }

  private resetDictationCueState(): void {
    this.filledBlankIndices = [];
    this.activeBlankIndex = 0;
    this.dictationInputValue = '';
    this.dictationRevealed = false;
    this.dictationFeedback = null;
    this.submittedFullDiff = null;
  }

  private renderDictationTab(root: HTMLElement, restoreInputFocus = false): void {
    const cue = this.getActiveCue();
    if (!cue) {
      root.appendChild(
        el(
          'div',
          'lf-sp-empty-state',
          this.isTranscriptLoading
            ? 'Loading transcript...'
            : 'No transcript cues available for Dictation.',
        ),
      );
      return;
    }

    if (this.dictationSessionStartMs === null) {
      this.dictationSessionStartMs = Date.now();
    }

    // Header: Cue indicator + Mode toggle
    const topRow = el('div', 'lf-sp-row lf-sp-between');
    topRow.appendChild(
      el('span', 'lf-sp-badge lf-badge-violet', `Cue ${this.currentCueIndex + 1} / ${this.segments.length}`),
    );

    const modeGroup = el('div', 'lf-sp-segmented');
    const keywordsBtn = el(
      'button',
      `lf-sp-seg-btn${this.dictationMode === 'keywords' ? ' lf-seg-active' : ''}`,
      'Keywords (Đục lỗ)',
    );
    keywordsBtn.type = 'button';
    keywordsBtn.addEventListener('click', () => {
      this.dictationMode = 'keywords';
      this.resetDictationCueState();
      this.renderActiveTab();
    });

    const fullBtn = el(
      'button',
      `lf-sp-seg-btn${this.dictationMode === 'full' ? ' lf-seg-active' : ''}`,
      'Full Sentence',
    );
    fullBtn.type = 'button';
    fullBtn.addEventListener('click', () => {
      this.dictationMode = 'full';
      this.resetDictationCueState();
      this.renderActiveTab();
    });

    modeGroup.appendChild(keywordsBtn);
    modeGroup.appendChild(fullBtn);
    topRow.appendChild(modeGroup);
    root.appendChild(topRow);

    // Speed + Loop + Peek controls
    const controlsRow = el('div', 'lf-sp-row lf-sp-between lf-sp-wrap');
    controlsRow.appendChild(this.buildSpeedSelector([0.5, 0.75, 1.0]));

    const togglesWrap = el('div', 'lf-sp-row lf-sp-gap-sm');

    const loopLabel = el('label', 'lf-sp-toggle-label');
    const loopCheck = el('input');
    loopCheck.type = 'checkbox';
    loopCheck.checked = this.dictationLoopEnabled;
    isolateKeyboardEvents(loopCheck);
    loopCheck.addEventListener('change', () => {
      this.dictationLoopEnabled = loopCheck.checked;
      this.syncDictationLoopTimer();
    });
    loopLabel.appendChild(loopCheck);
    loopLabel.appendChild(document.createTextNode('Loop'));

    const peekBtn = el(
      'button',
      `lf-sp-btn lf-btn-ghost${this.peekSubtitle ? ' lf-btn-active-pill' : ''}`,
      this.peekSubtitle ? 'Hide Sub' : 'Peek Sub',
    );
    peekBtn.type = 'button';
    peekBtn.addEventListener('click', () => {
      this.peekSubtitle = !this.peekSubtitle;
      this.updateVisibilityAndMask();
      this.renderActiveTab();
    });

    togglesWrap.appendChild(loopLabel);
    togglesWrap.appendChild(peekBtn);
    controlsRow.appendChild(togglesWrap);
    root.appendChild(controlsRow);

    // Diff / Prompt Card
    const card = el('div', 'lf-sp-card lf-dictation-card');
    const blanks = getKeywordBlanks(cue.text);
    const activeBlank = blanks[this.activeBlankIndex] || null;

    if (this.dictationRevealed) {
      card.appendChild(el('div', 'lf-sp-revealed-text', cue.text));
    } else if (this.dictationMode === 'keywords') {
      const tokensWrap = el('div', 'lf-sp-tokens-wrap');
      const rawTokens = cue.text.trim().split(/\s+/);
      const blankMap = new Map<number, { word: string; cleanWord: string; blankIdx: number }>();
      blanks.forEach((b, i) => blankMap.set(b.tokenIndex, { ...b, blankIdx: i }));

      rawTokens.forEach((token, idx) => {
        const entry = blankMap.get(idx);
        if (!entry) {
          tokensWrap.appendChild(el('span', 'lf-sp-plain-word', token));
          return;
        }
        const isFilled = this.filledBlankIndices.includes(entry.blankIdx);
        const isActive = entry.blankIdx === this.activeBlankIndex;

        if (isFilled) {
          const badge = el('button', 'lf-sp-pill-word lf-pill-correct', `${entry.word} ✓`);
          badge.type = 'button';
          badge.addEventListener('click', () => {
            this.activeBlankIndex = entry.blankIdx;
            this.renderActiveTab();
          });
          tokensWrap.appendChild(badge);
        } else {
          const masked = '_'.repeat(Math.min(entry.cleanWord.length, 6));
          const label = isActive ? `${masked} (${entry.cleanWord.length})` : masked;
          const cls = isActive
            ? 'lf-sp-pill-word lf-pill-active-blank'
            : 'lf-sp-pill-word lf-pill-blank';
          const badge = el('button', cls, label);
          badge.type = 'button';
          badge.addEventListener('click', () => {
            this.activeBlankIndex = entry.blankIdx;
            this.renderActiveTab();
          });
          tokensWrap.appendChild(badge);
        }
      });
      card.appendChild(tokensWrap);
    } else if (this.submittedFullDiff) {
      const diffWrap = el('div', 'lf-sp-tokens-wrap');
      this.submittedFullDiff.diff.forEach((item) => {
        if (item.isCorrect) {
          diffWrap.appendChild(el('span', 'lf-sp-pill-word lf-pill-correct', `${item.targetWord} ✓`));
        } else {
          const errWrap = el('span', 'lf-sp-diff-err-group');
          const wrong = el(
            'span',
            'lf-sp-pill-word lf-pill-wrong',
            `${item.userWord || '(missing)'} ✗`,
          );
          const expected = el('span', 'lf-sp-expected-hint', `(${item.targetWord})`);
          errWrap.appendChild(wrong);
          errWrap.appendChild(expected);
          diffWrap.appendChild(errWrap);
        }
      });
      card.appendChild(diffWrap);
    } else {
      const maskWrap = el('div', 'lf-sp-tokens-wrap');
      cue.text
        .trim()
        .split(/\s+/)
        .forEach((word) => {
          const dots = word
            .split('')
            .map((ch) => (/[a-zA-Z0-9]/.test(ch) ? '•' : ch))
            .join('');
          maskWrap.appendChild(el('span', 'lf-sp-dot-mask', dots));
        });
      card.appendChild(maskWrap);
    }
    root.appendChild(card);

    // Input box
    const allKeywordsDone =
      this.dictationMode === 'keywords' &&
      blanks.length > 0 &&
      this.filledBlankIndices.length >= blanks.length;

    const input = el('input', 'lf-sp-input lf-dictation-input');
    input.type = 'text';
    input.value = this.dictationInputValue;
    input.disabled = allKeywordsDone;
    input.placeholder =
      this.dictationMode === 'keywords'
        ? activeBlank
          ? `Type missing word #${this.activeBlankIndex + 1} (${activeBlank.cleanWord.length} letters) + Enter`
          : 'All keywords completed!'
        : 'Type the full sentence you hear + Enter';
    isolateKeyboardEvents(input);

    input.addEventListener('input', () => {
      this.dictationInputValue = input.value;
      this.dictationFeedback = null;
    });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        this.handleCheckDictation();
      }
    });
    root.appendChild(input);

    // Feedback alert
    if (this.dictationFeedback) {
      const fb = el(
        'div',
        `lf-sp-feedback ${
          this.dictationFeedback.type === 'success' ? 'lf-feedback-success' : 'lf-feedback-error'
        }`,
        this.dictationFeedback.message,
      );
      root.appendChild(fb);
    }

    // Action Buttons
    const actionRow = el('div', 'lf-sp-row lf-sp-between lf-sp-wrap');
    const leftBtns = el('div', 'lf-sp-row lf-sp-gap-xs');

    const checkBtn = el('button', 'lf-sp-btn lf-btn-primary', 'Check (Enter)');
    checkBtn.type = 'button';
    checkBtn.disabled = allKeywordsDone;
    checkBtn.addEventListener('click', () => this.handleCheckDictation());

    const hintBtn = el('button', 'lf-sp-btn lf-btn-warning', 'Hint');
    hintBtn.type = 'button';
    hintBtn.disabled = allKeywordsDone;
    hintBtn.addEventListener('click', () => this.handleDictationHint());

    const revealBtn = el('button', 'lf-sp-btn lf-btn-ghost', 'Reveal');
    revealBtn.type = 'button';
    revealBtn.addEventListener('click', () => this.handleDictationReveal());

    const replayBtn = el('button', 'lf-sp-btn lf-btn-ghost', 'Replay');
    replayBtn.type = 'button';
    replayBtn.addEventListener('click', () => this.replayCurrentCue());

    leftBtns.appendChild(checkBtn);
    leftBtns.appendChild(hintBtn);
    leftBtns.appendChild(revealBtn);
    leftBtns.appendChild(replayBtn);

    const navBtns = el('div', 'lf-sp-row lf-sp-gap-xs');
    const prevBtn = el('button', 'lf-sp-btn lf-btn-secondary', 'Prev');
    prevBtn.type = 'button';
    prevBtn.disabled = this.currentCueIndex === 0;
    prevBtn.addEventListener('click', () => this.jumpToCue(this.currentCueIndex - 1, true));

    const nextBtn = el('button', 'lf-sp-btn lf-btn-secondary', 'Next');
    nextBtn.type = 'button';
    nextBtn.disabled = this.currentCueIndex >= this.segments.length - 1;
    nextBtn.addEventListener('click', () => this.jumpToCue(this.currentCueIndex + 1, true));

    navBtns.appendChild(prevBtn);
    navBtns.appendChild(nextBtn);

    actionRow.appendChild(leftBtns);
    actionRow.appendChild(navBtns);
    root.appendChild(actionRow);

    // Progress & Save Session
    const statsBox = el('div', 'lf-sp-stats-box');
    const statsRow = el('div', 'lf-sp-row lf-sp-between');
    const completedCount = this.dictationCompletedIndices.length;
    const accuracy = computeDictationAccuracy(completedCount, this.dictationMistakes);

    statsRow.appendChild(
      el('span', 'lf-sp-stat-text', `Completed: ${completedCount} / ${this.segments.length}`),
    );
    statsRow.appendChild(
      el('span', 'lf-sp-stat-text', `Mistakes: ${this.dictationMistakes} (${accuracy}%)`),
    );

    const progressTrack = el('div', 'lf-sp-progress-track');
    const progressFill = el('div', 'lf-sp-progress-fill');
    const pct = this.segments.length > 0 ? (completedCount / this.segments.length) * 100 : 0;
    progressFill.style.width = `${Math.min(100, Math.round(pct))}%`;
    progressTrack.appendChild(progressFill);

    const saveBtn = el(
      'button',
      'lf-sp-btn lf-btn-teal lf-btn-full',
      this.isSavingDictation ? 'Saving Session...' : 'Save Session',
    );
    saveBtn.type = 'button';
    saveBtn.disabled = this.isSavingDictation || !this.videoId;
    saveBtn.addEventListener('click', () => this.handleSaveDictationSession());

    statsBox.appendChild(statsRow);
    statsBox.appendChild(progressTrack);
    statsBox.appendChild(saveBtn);

    if (this.dictationSaveStatus) {
      statsBox.appendChild(
        el(
          'div',
          `lf-sp-save-status ${
            this.dictationSaveStatus.type === 'success' ? 'lf-status-ok' : 'lf-status-err'
          }`,
          this.dictationSaveStatus.message,
        ),
      );
    }

    root.appendChild(statsBox);

    // Keep typing smooth after re-render (including when solving a blank clears dictationInputValue)
    if (!allKeywordsDone && (restoreInputFocus || this.dictationInputValue)) {
      queueMicrotask(() => {
        const currentInput = this.bodyContainer?.querySelector<HTMLInputElement>('.lf-dictation-input');
        if (currentInput && !currentInput.disabled && document.activeElement !== currentInput) {
          currentInput.focus();
        }
      });
    }
  }

  private handleCheckDictation(): void {
    const cue = this.getActiveCue();
    if (!cue) return;

    this.dictationFeedback = null;
    const targetSentence = cue.text;

    if (this.dictationMode === 'keywords') {
      const blanks = getKeywordBlanks(targetSentence);
      const activeBlank = blanks[this.activeBlankIndex];
      if (!activeBlank) return;

      const typed = this.dictationInputValue.trim();
      if (!typed) {
        this.dictationFeedback = {
          type: 'error',
          message: 'Please type the word you heard before checking.',
        };
        this.renderActiveTab();
        return;
      }

      const isWordMatch = checkKeywordMatch(activeBlank.cleanWord, typed) || checkKeywordMatch(activeBlank.word, typed);
      const isFullMatch = checkKeywordMatch(targetSentence, typed);

      if (isWordMatch || isFullMatch) {
        const nextFilled = isFullMatch
          ? blanks.map((_, i) => i)
          : Array.from(new Set([...this.filledBlankIndices, this.activeBlankIndex]));

        this.filledBlankIndices = nextFilled;
        this.dictationInputValue = '';

        if (nextFilled.length >= blanks.length) {
          if (!this.dictationCompletedIndices.includes(this.currentCueIndex)) {
            this.dictationCompletedIndices = [...this.dictationCompletedIndices, this.currentCueIndex];
          }
          this.dictationFeedback = {
            type: 'success',
            message: `Correct: "${activeBlank.word}"! Cue completed.`,
          };
          this.scheduleAutoAdvance();
        } else {
          this.dictationFeedback = {
            type: 'success',
            message: `Correct: "${activeBlank.word}"! Fill the next blank.`,
          };
          const remaining = blanks.map((_, i) => i).filter((i) => !nextFilled.includes(i));
          if (remaining.length > 0) {
            this.activeBlankIndex = remaining[0];
          }
        }
      } else {
        this.dictationMistakes += 1;
        this.dictationFeedback = {
          type: 'error',
          message: `"${typed}" is not quite right. Replaying cue...`,
        };
        this.replayCurrentCue();
      }

      this.renderActiveTab();
      return;
    }

    // Full Sentence mode
    const trimmedInput = this.dictationInputValue.trim();
    if (!trimmedInput) {
      this.dictationFeedback = {
        type: 'error',
        message: 'Please type the full sentence before checking.',
      };
      this.renderActiveTab();
      return;
    }

    const diffResult = computeFullSentenceDiff(targetSentence, trimmedInput);
    this.submittedFullDiff = diffResult;

    if (diffResult.isAllCorrect) {
      if (!this.dictationCompletedIndices.includes(this.currentCueIndex)) {
        this.dictationCompletedIndices = [...this.dictationCompletedIndices, this.currentCueIndex];
      }
      this.dictationFeedback = {
        type: 'success',
        message: '100% accurate! Great listening.',
      };
      this.scheduleAutoAdvance();
    } else {
      this.dictationMistakes += Math.max(1, diffResult.errorCount);
      this.dictationFeedback = {
        type: 'error',
        message: `Found ${diffResult.errorCount} mismatch(es). Replaying cue...`,
      };
      this.replayCurrentCue();
    }

    this.renderActiveTab();
  }

  private scheduleAutoAdvance(): void {
    if (this.autoAdvanceTimer) {
      clearTimeout(this.autoAdvanceTimer);
    }
    this.autoAdvanceTimer = setTimeout(() => {
      this.autoAdvanceTimer = null;
      if (this.activeTab === 'dictation' && this.currentCueIndex + 1 < this.segments.length) {
        this.jumpToCue(this.currentCueIndex + 1, true);
      }
    }, 900);
  }

  private handleDictationHint(): void {
    const cue = this.getActiveCue();
    if (!cue) return;

    if (this.dictationMode === 'keywords') {
      const blanks = getKeywordBlanks(cue.text);
      const activeBlank = blanks[this.activeBlankIndex];
      if (!activeBlank) return;
      const target = activeBlank.cleanWord;
      const nextLen = Math.min(target.length, this.dictationInputValue.length + 1);
      this.dictationInputValue = target.slice(0, nextLen);
    } else {
      const target = cue.text;
      const nextLen = Math.min(target.length, this.dictationInputValue.length + 1);
      this.dictationInputValue = target.slice(0, nextLen);
    }
    this.renderActiveTab();
  }

  private handleDictationReveal(): void {
    const cue = this.getActiveCue();
    if (!cue) return;
    this.dictationRevealed = true;
    if (this.dictationMode === 'keywords') {
      const blanks = getKeywordBlanks(cue.text);
      this.filledBlankIndices = blanks.map((_, i) => i);
    }
    this.renderActiveTab();
  }

  private handleSaveDictationSession(): void {
    if (!this.videoId || this.segments.length === 0 || this.isSavingDictation) return;

    this.isSavingDictation = true;
    this.dictationSaveStatus = null;
    this.renderActiveTab();

    const reqVideoId = this.videoId;
    const completedSegments = this.dictationCompletedIndices.length;
    const totalSegments = this.segments.length;
    const accuracyScore = computeDictationAccuracy(completedSegments, this.dictationMistakes);
    const timeSpentSeconds = this.dictationSessionStartMs
      ? Math.max(1, Math.round((Date.now() - this.dictationSessionStartMs) / 1000))
      : 0;

    safeSendRuntimeMessage(
      {
        action: 'RECORD_DICTATION_SESSION',
        payload: {
          videoId: reqVideoId,
          completedSegments,
          totalSegments,
          accuracyScore,
          timeSpentSeconds,
          mistakesCount: this.dictationMistakes,
        },
      },
      (res) => {
        if (this.panelEl === null || this.videoId !== reqVideoId) {
          return;
        }
        this.isSavingDictation = false;
        if (res && res.ok) {
          this.dictationSaveStatus = {
            type: 'success',
            message: `Session saved! Accuracy: ${accuracyScore}%`,
          };
        } else if (res?.code === 'UNAUTHORIZED') {
          this.authRequired = true;
          this.dictationSaveStatus = {
            type: 'error',
            message: 'Log in via LinguaFlow extension popup to save sessions.',
          };
          this.renderHeaderAndBanner();
        } else {
          this.dictationSaveStatus = {
            type: 'error',
            message:
              res?.error === EXTENSION_CONTEXT_INVALIDATED_ERROR
                ? EXTENSION_CONTEXT_INVALIDATED_MESSAGE
                : res?.error || 'Could not save dictation session.',
          };
        }
        this.renderActiveTab();
      },
    );
  }

  /* ========================================================
     TAB 3: SHADOWING (LUYỆN NÓI)
     ======================================================== */

  private renderShadowingTab(root: HTMLElement): void {
    const cue = this.getActiveCue();
    if (!cue) {
      root.appendChild(
        el(
          'div',
          'lf-sp-empty-state',
          this.isTranscriptLoading
            ? 'Loading transcript...'
            : 'No transcript cues available for Shadowing.',
        ),
      );
      return;
    }

    // Header row: Cue badge + Prev/Next
    const topRow = el('div', 'lf-sp-row lf-sp-between');
    topRow.appendChild(
      el('span', 'lf-sp-badge lf-badge-teal', `Cue ${this.currentCueIndex + 1} / ${this.segments.length}`),
    );

    const navBtns = el('div', 'lf-sp-row lf-sp-gap-xs');
    const prevBtn = el('button', 'lf-sp-btn lf-btn-secondary', 'Prev');
    prevBtn.type = 'button';
    prevBtn.disabled = this.currentCueIndex === 0 || this.isRecording;
    prevBtn.addEventListener('click', () => this.jumpToCue(this.currentCueIndex - 1, false));

    const nextBtn = el('button', 'lf-sp-btn lf-btn-secondary', 'Next');
    nextBtn.type = 'button';
    nextBtn.disabled = this.currentCueIndex >= this.segments.length - 1 || this.isRecording;
    nextBtn.addEventListener('click', () => this.jumpToCue(this.currentCueIndex + 1, false));

    navBtns.appendChild(prevBtn);
    navBtns.appendChild(nextBtn);
    topRow.appendChild(navBtns);
    root.appendChild(topRow);

    // Speed & Auto-pause bar
    const settingsRow = el('div', 'lf-sp-row lf-sp-between lf-sp-wrap');
    settingsRow.appendChild(this.buildSpeedSelector([0.75, 0.85, 1.0]));

    const autoPauseLabel = el('label', 'lf-sp-toggle-label');
    const autoPauseCheck = el('input');
    autoPauseCheck.type = 'checkbox';
    autoPauseCheck.checked = this.autoPauseShadowing;
    isolateKeyboardEvents(autoPauseCheck);
    autoPauseCheck.addEventListener('change', () => {
      this.autoPauseShadowing = autoPauseCheck.checked;
    });
    autoPauseLabel.appendChild(autoPauseCheck);
    autoPauseLabel.appendChild(document.createTextNode('Auto-pause'));
    settingsRow.appendChild(autoPauseLabel);
    root.appendChild(settingsRow);

    // Target Sentence Card
    const targetCard = el('div', 'lf-sp-card lf-shadow-target-card');
    const targetMeta = el('div', 'lf-sp-row lf-sp-between');
    targetMeta.appendChild(el('span', 'lf-sp-label', 'Target Sentence'));
    targetMeta.appendChild(
      el('span', 'lf-sp-time-badge', `${formatTime(cue.startSeconds)} - ${formatTime(cue.endSeconds)}`),
    );
    targetCard.appendChild(targetMeta);
    targetCard.appendChild(el('div', 'lf-sp-target-text', cue.text));
    if (cue.translation) {
      targetCard.appendChild(el('div', 'lf-sp-cue-translation', cue.translation));
    }
    root.appendChild(targetCard);

    // Smart Shadow 1-click button
    const smartBtn = el(
      'button',
      'lf-sp-btn lf-btn-gradient lf-btn-full',
      this.isSmartShadowActive
        ? 'Playing Native Cue...'
        : 'Smart Shadow (1-Click: Listen -> 3s -> Record)',
    );
    smartBtn.type = 'button';
    smartBtn.disabled =
      this.isSmartShadowActive || this.isCountdown || this.isRecording || this.isEvaluatingSpeech;
    smartBtn.addEventListener('click', () => this.handleSmartShadowFlow());
    root.appendChild(smartBtn);

    // Manual Listen + Record / Stop & Evaluate controls
    const controlsRow = el('div', 'lf-sp-row lf-sp-gap-sm');

    const listenBtn = el('button', 'lf-sp-btn lf-btn-light-blue lf-flex-1', 'Listen Cue');
    listenBtn.type = 'button';
    listenBtn.disabled =
      this.isSmartShadowActive || this.isCountdown || this.isRecording || this.isEvaluatingSpeech;
    listenBtn.addEventListener('click', () => this.playNativeCue(false));

    controlsRow.appendChild(listenBtn);

    if (!this.isRecording) {
      const recordLabel = this.isCountdown ? `Starting in ${this.countdownNumber}...` : 'Record';
      const recordBtn = el('button', 'lf-sp-btn lf-btn-danger lf-flex-1', recordLabel);
      recordBtn.type = 'button';
      recordBtn.disabled =
        this.isCountdown || this.isSmartShadowActive || this.isEvaluatingSpeech;
      recordBtn.addEventListener('click', () => this.startCountdownThenRecord());
      controlsRow.appendChild(recordBtn);
    } else {
      const stopBtn = el('button', 'lf-sp-btn lf-btn-warning-solid lf-flex-1', 'Stop & Evaluate');
      stopBtn.type = 'button';
      stopBtn.disabled = this.isEvaluatingSpeech;
      stopBtn.addEventListener('click', () => this.stopAndEvaluateRecording());
      controlsRow.appendChild(stopBtn);
    }

    root.appendChild(controlsRow);

    if (this.isRecording) {
      const recBanner = el('div', 'lf-sp-recording-banner');
      recBanner.appendChild(el('span', 'lf-rec-dot'));
      recBanner.appendChild(
        el('span', undefined, 'Recording microphone (auto-stops at 20s)... Speak clearly!'),
      );
      root.appendChild(recBanner);
    }

    if (this.isEvaluatingSpeech) {
      const loading = el('div', 'lf-sp-loading-row');
      loading.appendChild(el('div', 'lf-blue-spinner'));
      loading.appendChild(el('span', undefined, 'Evaluating pronunciation with LinguaFlow AI...'));
      root.appendChild(loading);
    }

    if (this.shadowingError) {
      root.appendChild(el('div', 'lf-sp-feedback lf-feedback-error', this.shadowingError));
    }

    // Evaluation Results Card
    if (this.shadowingEvaluation) {
      this.renderShadowingResults(root, this.shadowingEvaluation);
    } else if (this.recordedBlob) {
      // Allow A/B playback even if evaluation errored or user wants to replay
      root.appendChild(this.buildAbComparisonRow());
    }
  }

  private renderShadowingResults(root: HTMLElement, evalRes: ShadowingEvaluationResult): void {
    const resCard = el('div', 'lf-sp-card lf-shadow-result-card');

    const scoreRow = el('div', 'lf-sp-row lf-sp-between');
    const scoreBox = el('div');
    scoreBox.appendChild(el('div', 'lf-sp-label', 'Pronunciation Score'));
    const scoreTier =
      evalRes.overallScore >= 80
        ? 'lf-score-good'
        : evalRes.overallScore >= 60
          ? 'lf-score-mid'
          : 'lf-score-low';
    scoreBox.appendChild(el('div', `lf-sp-score-num ${scoreTier}`, `${evalRes.overallScore}/100`));

    const tierLabel =
      evalRes.overallScore >= 80
        ? 'Fluent'
        : evalRes.overallScore >= 60
          ? 'Good Effort'
          : 'Needs Practice';
    const tierBadge = el('span', `lf-sp-badge ${scoreTier}`, tierLabel);

    scoreRow.appendChild(scoreBox);
    scoreRow.appendChild(tierBadge);
    resCard.appendChild(scoreRow);

    if (evalRes.wordsEvaluation && evalRes.wordsEvaluation.length > 0) {
      resCard.appendChild(el('div', 'lf-sp-label lf-mt-xs', 'Word Breakdown (hover/click for tips):'));
      const wordsWrap = el('div', 'lf-sp-tokens-wrap');

      evalRes.wordsEvaluation.forEach((w) => {
        const statusCls =
          w.status === 'correct'
            ? 'lf-word-correct'
            : w.status === 'minor_error'
              ? 'lf-word-minor'
              : 'lf-word-error';

        const badge = el('button', `lf-sp-eval-word ${statusCls}`, w.word);
        badge.type = 'button';
        badge.title = w.phonemeFeedback || 'Pronounced accurately';
        badge.addEventListener('click', () => {
          this.selectedPhonemeDetail = {
            word: w.word,
            feedback: w.phonemeFeedback || 'Pronounced accurately.',
          };
          this.renderActiveTab();
        });
        wordsWrap.appendChild(badge);
      });

      resCard.appendChild(wordsWrap);

      if (this.selectedPhonemeDetail) {
        resCard.appendChild(
          el(
            'div',
            'lf-sp-phoneme-detail',
            `${this.selectedPhonemeDetail.word}: ${this.selectedPhonemeDetail.feedback}`,
          ),
        );
      }
    }

    if (evalRes.generalTips) {
      resCard.appendChild(el('div', 'lf-sp-tips-box', evalRes.generalTips));
    }

    resCard.appendChild(el('div', 'lf-sp-label lf-mt-xs', 'A/B Comparison'));
    resCard.appendChild(this.buildAbComparisonRow());

    root.appendChild(resCard);
  }

  private buildAbComparisonRow(): HTMLElement {
    const abRow = el('div', 'lf-sp-row lf-sp-gap-sm');

    const playNativeBtn = el('button', 'lf-sp-btn lf-btn-light-blue lf-flex-1', 'Play Native');
    playNativeBtn.type = 'button';
    playNativeBtn.addEventListener('click', () => this.playNativeCue(false));

    const playMineBtn = el(
      'button',
      'lf-sp-btn lf-btn-teal-light lf-flex-1',
      this.isPlayingMine ? 'Stop Mine' : 'Play Mine',
    );
    playMineBtn.type = 'button';
    playMineBtn.disabled = !this.recordedBlob;
    playMineBtn.addEventListener('click', () => {
      if (this.isPlayingMine) {
        stopPlayback();
        this.isPlayingMine = false;
        this.renderActiveTab();
        return;
      }
      if (!this.recordedBlob) return;
      this.isPlayingMine = true;
      this.renderActiveTab();
      playRecordedBlob(this.recordedBlob)
        .catch((err) => {
          this.shadowingError = err instanceof Error ? err.message : 'Could not play recording.';
        })
        .finally(() => {
          this.isPlayingMine = false;
          this.renderActiveTab();
        });
    });

    abRow.appendChild(playNativeBtn);
    abRow.appendChild(playMineBtn);
    return abRow;
  }

  private playNativeCue(startCountdownAfter: boolean): void {
    const video = this.getVideoElement();
    const cue = this.getActiveCue();
    if (!video || !cue) return;

    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
      this.isCountdown = false;
    }
    if (this.cueMonitorTimer) {
      clearInterval(this.cueMonitorTimer);
      this.cueMonitorTimer = null;
    }
    if (this.cueSafetyTimeout) {
      clearTimeout(this.cueSafetyTimeout);
      this.cueSafetyTimeout = null;
    }

    video.playbackRate = this.playbackSpeed;
    video.currentTime = cue.startSeconds;
    video.play().catch(() => {});

    const finishCuePlayback = () => {
      if (this.cueMonitorTimer) {
        clearInterval(this.cueMonitorTimer);
        this.cueMonitorTimer = null;
      }
      if (this.cueSafetyTimeout) {
        clearTimeout(this.cueSafetyTimeout);
        this.cueSafetyTimeout = null;
      }

      if (startCountdownAfter || this.autoPauseShadowing) {
        video.pause();
        video.currentTime = cue.startSeconds;
      }

      if (startCountdownAfter) {
        this.isSmartShadowActive = false;
        this.startCountdownThenRecord();
      }
    };

    const shouldMonitorEnd = startCountdownAfter || this.autoPauseShadowing;
    if (shouldMonitorEnd) {
      this.cueMonitorTimer = setInterval(() => {
        if (video.currentTime >= cue.endSeconds) {
          finishCuePlayback();
        }
      }, 50);

      const speed = this.playbackSpeed > 0 ? this.playbackSpeed : 1;
      const maxWaitMs = Math.max(800, ((cue.endSeconds - cue.startSeconds) / speed) * 1000 + 800);
      this.cueSafetyTimeout = setTimeout(() => {
        if (this.isSmartShadowActive || this.autoPauseShadowing) {
          finishCuePlayback();
        }
      }, maxWaitMs);
    }
  }

  private handleSmartShadowFlow(): void {
    const cue = this.getActiveCue();
    if (!cue) return;

    this.shadowingError = null;
    this.isSmartShadowActive = true;
    this.renderActiveTab();
    this.playNativeCue(true);
  }

  private startCountdownThenRecord(): void {
    this.recordingEpoch += 1;
    this.cancelShadowingTimersOnly();

    const video = this.getVideoElement();
    if (video && !video.paused) {
      video.pause();
    }

    this.shadowingError = null;
    this.shadowingEvaluation = null;
    this.selectedPhonemeDetail = null;
    this.isCountdown = true;
    this.countdownNumber = 3;
    this.renderActiveTab();

    let remaining = 3;
    this.countdownTimer = setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        this.countdownNumber = remaining;
        this.renderActiveTab();
      } else {
        if (this.countdownTimer) {
          clearInterval(this.countdownTimer);
          this.countdownTimer = null;
        }
        this.isCountdown = false;
        this.beginMicCapture();
      }
    }, 1000);
  }

  private async beginMicCapture(): Promise<void> {
    const epoch = this.recordingEpoch;
    this.shadowingError = null;
    try {
      const handle = await startMicRecording((autoBlob) => {
        if (epoch !== this.recordingEpoch || this.panelEl === null) {
          return;
        }
        this.micHandle = null;
        this.isRecording = false;
        this.recordedBlob = autoBlob;
        this.evaluateRecordedBlob(autoBlob);
      });
      if (epoch !== this.recordingEpoch || this.panelEl === null) {
        handle.cancel();
        return;
      }
      this.micHandle = handle;
      this.isRecording = true;
      this.renderActiveTab();
    } catch (err) {
      if (epoch !== this.recordingEpoch || this.panelEl === null) {
        return;
      }
      this.isRecording = false;
      this.micHandle = null;
      if (err instanceof MicRecorderError) {
        this.shadowingError = err.message;
      } else {
        this.shadowingError = 'Could not access microphone.';
      }
      this.renderActiveTab();
    }
  }

  private async stopAndEvaluateRecording(): Promise<void> {
    if (!this.micHandle) {
      this.isRecording = false;
      this.renderActiveTab();
      return;
    }

    const handle = this.micHandle;
    this.micHandle = null;
    this.isRecording = false;
    this.isEvaluatingSpeech = true;
    this.renderActiveTab();

    try {
      const blob = await handle.stop();
      this.recordedBlob = blob;
      await this.evaluateRecordedBlob(blob);
    } catch (err) {
      this.isEvaluatingSpeech = false;
      this.shadowingError =
        err instanceof Error ? err.message : 'Failed to process microphone recording.';
      this.renderActiveTab();
    }
  }

  private async evaluateRecordedBlob(blob: Blob): Promise<void> {
    const cue = this.getActiveCue();
    if (!cue) {
      this.isEvaluatingSpeech = false;
      this.renderActiveTab();
      return;
    }

    const reqVideoId = this.videoId;
    const reqCueIndex = this.currentCueIndex;
    const reqEpoch = this.recordingEpoch;

    this.isEvaluatingSpeech = true;
    this.shadowingError = null;
    this.renderActiveTab();

    try {
      const userAudioBase64 = await blobToDataUrl(blob);

      if (
        this.panelEl === null ||
        this.videoId !== reqVideoId ||
        this.currentCueIndex !== reqCueIndex ||
        reqEpoch !== this.recordingEpoch
      ) {
        return;
      }

      safeSendRuntimeMessage(
        {
          action: 'SHADOWING_EVALUATE',
          payload: {
            targetText: cue.text,
            userAudioBase64,
            userTranscript: '',
            videoId: reqVideoId || undefined,
            segmentIndex: cue.index,
          },
        },
        (res) => {
          if (
            this.panelEl === null ||
            this.videoId !== reqVideoId ||
            this.currentCueIndex !== reqCueIndex ||
            reqEpoch !== this.recordingEpoch
          ) {
            return;
          }

          this.isEvaluatingSpeech = false;
          if (res && res.ok && res.data) {
            this.shadowingEvaluation = res.data as ShadowingEvaluationResult;
            this.selectedPhonemeDetail = null;
          } else if (res?.code === 'UNAUTHORIZED') {
            this.authRequired = true;
            this.shadowingError =
              'Please log in via the LinguaFlow extension popup to evaluate speech.';
            this.renderHeaderAndBanner();
          } else {
            this.shadowingError =
              res?.error === EXTENSION_CONTEXT_INVALIDATED_ERROR
                ? EXTENSION_CONTEXT_INVALIDATED_MESSAGE
                : res?.error || 'Speech evaluation failed. You can still replay your recording.';
          }
          this.renderActiveTab();
        },
      );
    } catch (err) {
      if (
        this.panelEl === null ||
        this.videoId !== reqVideoId ||
        this.currentCueIndex !== reqCueIndex ||
        reqEpoch !== this.recordingEpoch
      ) {
        return;
      }
      this.isEvaluatingSpeech = false;
      this.shadowingError =
        err instanceof Error ? err.message : 'Failed to encode recorded audio.';
      this.renderActiveTab();
    }
  }

  private cancelShadowingTimersOnly(): void {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    if (this.cueMonitorTimer) {
      clearInterval(this.cueMonitorTimer);
      this.cueMonitorTimer = null;
    }
    if (this.cueSafetyTimeout) {
      clearTimeout(this.cueSafetyTimeout);
      this.cueSafetyTimeout = null;
    }
  }

  private cancelShadowingFlow(): void {
    this.recordingEpoch += 1;
    this.cancelShadowingTimersOnly();
    if (this.micHandle) {
      this.micHandle.cancel();
      this.micHandle = null;
    }
    stopPlayback();
    this.isSmartShadowActive = false;
    this.isCountdown = false;
    this.isRecording = false;
    this.isEvaluatingSpeech = false;
    this.isPlayingMine = false;
  }

  /* ========================================================
     SUBTITLE SETTINGS SUB-VIEW
     ======================================================== */

  private ensureSubtitleSettingsSync(): void {
    if (this.subtitleSettingsSyncInitialized) return;
    this.isDestroyed = false;
    this.subtitleSettingsSyncInitialized = true;

    const loadSeq = this.subtitleSettingsSeq;

    this.subtitleSettingsUnsubscribe = subscribeSubtitleSettings((nextSettings) => {
      if (this.isDestroyed || this.pendingSettingsWrites > 0) return;
      this.subtitleSettingsSeq += 1;
      this.subtitleSettings = nextSettings;
      this.syncSettingsControlValues();
    });

    void loadSubtitleSettings().then((loaded) => {
      if (this.isDestroyed || this.subtitleSettingsSeq !== loadSeq) return;
      this.subtitleSettings = loaded;
      this.syncSettingsControlValues();
    });
  }

  private toggleSettingsView(): void {
    this.isSettingsOpen = !this.isSettingsOpen;
    this.renderHeaderAndBanner();
    this.renderActiveTab();
  }

  private applySettingsPatch(patch: Partial<SubtitleSettings>): void {
    this.subtitleSettingsSeq += 1;
    const next = sanitizeSubtitleSettings({ ...this.subtitleSettings, ...patch });
    this.subtitleSettings = next;
    this.syncSettingsControlValues();
    this.onSubtitleSettingsChange?.(next);

    this.pendingSettingsWrites += 1;
    void saveSubtitleSettings(patch).finally(() => {
      this.pendingSettingsWrites = Math.max(0, this.pendingSettingsWrites - 1);
    });
  }

  private handleResetSubtitleSettings(): void {
    this.subtitleSettingsSeq += 1;
    const defaults: SubtitleSettings = { ...DEFAULT_SUBTITLE_SETTINGS };
    this.subtitleSettings = defaults;
    this.syncSettingsControlValues();
    this.onSubtitleSettingsChange?.(defaults);

    this.pendingSettingsWrites += 1;
    void resetSubtitleSettings().finally(() => {
      this.pendingSettingsWrites = Math.max(0, this.pendingSettingsWrites - 1);
    });
  }

  private syncSettingsControlValues(): void {
    const controls = this.settingsControls;
    if (!controls) return;

    const s = this.subtitleSettings;
    if (controls.displayMode.value !== s.displayMode) {
      controls.displayMode.value = s.displayMode;
    }

    const syncRange = (input: HTMLInputElement, readout: HTMLElement, val: number, unit: string) => {
      const strVal = String(val);
      if (input.value !== strVal) {
        input.value = strVal;
      }
      readout.textContent = `${val}${unit}`;
    };

    syncRange(controls.primaryFontSize, controls.primaryFontSizeValue, s.primaryFontSize, 'px');
    syncRange(controls.secondaryFontSize, controls.secondaryFontSizeValue, s.secondaryFontSize, 'px');
    syncRange(controls.bgOpacity, controls.bgOpacityValue, s.bgOpacity, '%');
    syncRange(controls.bottomOffset, controls.bottomOffsetValue, s.bottomOffset, 'px');
    syncRange(controls.maxWidth, controls.maxWidthValue, s.maxWidth, '%');

    if (controls.primaryColor.value !== s.primaryColor) {
      controls.primaryColor.value = s.primaryColor;
    }
    controls.primaryColorValue.textContent = s.primaryColor;

    if (controls.secondaryColor.value !== s.secondaryColor) {
      controls.secondaryColor.value = s.secondaryColor;
    }
    controls.secondaryColorValue.textContent = s.secondaryColor;
  }

  private renderSettingsView(root: HTMLElement): void {
    const view = el('div', 'lf-sp-settings-view');

    // Header row inside settings view
    const headerRow = el('div', 'lf-sp-row lf-sp-between lf-sp-settings-header');
    const title = el('div', 'lf-sp-settings-title', 'Tùy chỉnh phụ đề');
    const backBtn = el('button', 'lf-sp-btn lf-btn-secondary lf-sp-settings-back-btn', 'Quay lại');
    backBtn.type = 'button';
    backBtn.title = 'Back to study tab';
    isolateKeyboardEvents(backBtn);
    backBtn.addEventListener('click', () => {
      this.isSettingsOpen = false;
      this.renderHeaderAndBanner();
      this.renderActiveTab();
    });
    headerRow.appendChild(title);
    headerRow.appendChild(backBtn);
    view.appendChild(headerRow);

    // Display Mode selector
    const modeField = el('div', 'lf-sp-setting-field lf-sp-setting-field-full');
    const modeHead = el('div', 'lf-sp-setting-head');
    modeHead.appendChild(el('span', 'lf-sp-setting-label', 'Chế độ hiển thị'));
    modeField.appendChild(modeHead);

    const displaySelect = el('select', 'lf-sp-input lf-sp-setting-select');
    displaySelect.dataset.setting = 'displayMode';
    if (typeof displaySelect.setAttribute === 'function') {
      displaySelect.setAttribute('aria-label', 'Chế độ hiển thị');
    }
    isolateKeyboardEvents(displaySelect);

    const modeOptions: Array<{ value: SubtitleDisplayMode; label: string }> = [
      { value: 'bilingual', label: 'Song ngữ (Gốc + Việt)' },
      { value: 'primary_only', label: 'Chỉ tiếng Anh (Gốc)' },
      { value: 'translation_only', label: 'Chỉ tiếng Việt (Dịch)' },
      { value: 'off', label: 'Tắt phụ đề overlay' },
    ];
    modeOptions.forEach(({ value, label }) => {
      const opt = el('option', undefined, label);
      opt.value = value;
      if (value === this.subtitleSettings.displayMode) {
        opt.selected = true;
      }
      displaySelect.appendChild(opt);
    });
    displaySelect.value = this.subtitleSettings.displayMode;
    displaySelect.addEventListener('change', () => {
      this.applySettingsPatch({
        displayMode: displaySelect.value as SubtitleDisplayMode,
      });
    });
    modeField.appendChild(displaySelect);
    view.appendChild(modeField);

    // 2-column compact slider & color grid
    const grid = el('div', 'lf-sp-settings-grid');

    type NumericSettingKey =
      | 'primaryFontSize'
      | 'secondaryFontSize'
      | 'bgOpacity'
      | 'bottomOffset'
      | 'maxWidth';

    const buildRangeControl = (
      key: NumericSettingKey,
      label: string,
      min: number,
      max: number,
      step: number,
      unit: string,
      fullWidth = false,
    ): { input: HTMLInputElement; valueEl: HTMLElement } => {
      const field = el(
        'div',
        `lf-sp-setting-field${fullWidth ? ' lf-sp-setting-field-full' : ''}`,
      );
      const head = el('div', 'lf-sp-setting-head');
      head.appendChild(el('span', 'lf-sp-setting-label', label));
      const initialVal = this.subtitleSettings[key];
      const valueEl = el('span', 'lf-sp-setting-value', `${initialVal}${unit}`);
      head.appendChild(valueEl);
      field.appendChild(head);

      const input = el('input', 'lf-sp-setting-range');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(initialVal);
      input.dataset.setting = key;
      if (typeof input.setAttribute === 'function') {
        input.setAttribute('min', String(min));
        input.setAttribute('max', String(max));
        input.setAttribute('step', String(step));
        input.setAttribute('aria-label', label);
      }
      isolateKeyboardEvents(input);

      input.addEventListener('input', () => {
        const parsed = Number(input.value);
        if (!Number.isFinite(parsed)) return;
        this.applySettingsPatch({ [key]: parsed });
      });
      input.addEventListener('change', () => {
        const parsed = Number(input.value);
        if (!Number.isFinite(parsed)) return;
        const candidate = sanitizeSubtitleSettings({ ...this.subtitleSettings, [key]: parsed });
        if (candidate[key] !== this.subtitleSettings[key]) {
          this.applySettingsPatch({ [key]: parsed });
        }
      });

      field.appendChild(input);
      grid.appendChild(field);
      return { input, valueEl };
    };

    type ColorSettingKey = 'primaryColor' | 'secondaryColor';

    const buildColorControl = (
      key: ColorSettingKey,
      label: string,
    ): { input: HTMLInputElement; valueEl: HTMLElement } => {
      const field = el('div', 'lf-sp-setting-field');
      const head = el('div', 'lf-sp-setting-head');
      head.appendChild(el('span', 'lf-sp-setting-label', label));
      field.appendChild(head);

      const row = el('div', 'lf-sp-setting-color-row');
      const input = el('input', 'lf-sp-setting-color');
      input.type = 'color';
      input.value = this.subtitleSettings[key];
      input.dataset.setting = key;
      if (typeof input.setAttribute === 'function') {
        input.setAttribute('aria-label', label);
      }
      isolateKeyboardEvents(input);

      const valueEl = el('span', 'lf-sp-setting-value', this.subtitleSettings[key]);

      input.addEventListener('input', () => {
        this.applySettingsPatch({ [key]: input.value });
      });
      input.addEventListener('change', () => {
        const candidate = sanitizeSubtitleSettings({
          ...this.subtitleSettings,
          [key]: input.value,
        });
        if (candidate[key] !== this.subtitleSettings[key]) {
          this.applySettingsPatch({ [key]: input.value });
        }
      });

      row.appendChild(input);
      row.appendChild(valueEl);
      field.appendChild(row);
      grid.appendChild(field);
      return { input, valueEl };
    };

    const primaryFontSize = buildRangeControl('primaryFontSize', 'Cỡ chữ gốc', 14, 36, 1, 'px');
    const secondaryFontSize = buildRangeControl('secondaryFontSize', 'Cỡ chữ dịch', 12, 28, 1, 'px');
    const primaryColor = buildColorControl('primaryColor', 'Màu chữ gốc');
    const secondaryColor = buildColorControl('secondaryColor', 'Màu chữ dịch');
    const bgOpacity = buildRangeControl('bgOpacity', 'Độ mờ nền', 0, 100, 1, '%');
    const bottomOffset = buildRangeControl('bottomOffset', 'Vị trí từ đáy', 20, 160, 2, 'px');
    const maxWidth = buildRangeControl('maxWidth', 'Độ rộng tối đa', 40, 95, 1, '%', true);

    view.appendChild(grid);

    // Footer with Reset to Default button
    const footer = el('div', 'lf-sp-settings-footer');
    const resetBtn = el(
      'button',
      'lf-sp-btn lf-btn-secondary lf-sp-reset-settings-btn',
      'Khôi phục mặc định',
    );
    resetBtn.type = 'button';
    resetBtn.title = 'Reset to Default';
    if (typeof resetBtn.setAttribute === 'function') {
      resetBtn.setAttribute('aria-label', 'Reset to Default');
    }
    isolateKeyboardEvents(resetBtn);
    resetBtn.addEventListener('click', () => {
      this.handleResetSubtitleSettings();
    });
    footer.appendChild(resetBtn);
    view.appendChild(footer);

    this.settingsControls = {
      displayMode: displaySelect,
      primaryFontSize: primaryFontSize.input,
      primaryFontSizeValue: primaryFontSize.valueEl,
      secondaryFontSize: secondaryFontSize.input,
      secondaryFontSizeValue: secondaryFontSize.valueEl,
      primaryColor: primaryColor.input,
      primaryColorValue: primaryColor.valueEl,
      secondaryColor: secondaryColor.input,
      secondaryColorValue: secondaryColor.valueEl,
      bgOpacity: bgOpacity.input,
      bgOpacityValue: bgOpacity.valueEl,
      bottomOffset: bottomOffset.input,
      bottomOffsetValue: bottomOffset.valueEl,
      maxWidth: maxWidth.input,
      maxWidthValue: maxWidth.valueEl,
    };

    root.appendChild(view);
  }

  /* ========================================================
     SHARED HELPERS
     ======================================================== */

  private buildSpeedSelector(speeds: number[]): HTMLElement {
    const wrap = el('div', 'lf-sp-row lf-sp-gap-xs');
    wrap.appendChild(el('span', 'lf-sp-label', 'Speed:'));

    speeds.forEach((spd) => {
      const isActive = Math.abs(this.playbackSpeed - spd) < 0.01;
      const btn = el(
        'button',
        `lf-sp-speed-btn${isActive ? ' lf-speed-active' : ''}`,
        `${spd}x`,
      );
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.playbackSpeed = spd;
        const video = this.getVideoElement();
        if (video) {
          video.playbackRate = spd;
        }
        this.renderActiveTab();
      });
      wrap.appendChild(btn);
    });

    return wrap;
  }

  private jumpToCue(index: number, autoPlay: boolean): void {
    if (index < 0 || index >= this.segments.length) return;
    this.recordingEpoch += 1;
    if (this.autoAdvanceTimer) {
      clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }
    if (this.activeTab === 'shadowing') {
      this.cancelShadowingFlow();
    }

    this.currentCueIndex = index;
    this.resetDictationCueState();
    this.shadowingEvaluation = null;
    this.shadowingError = null;
    this.selectedPhonemeDetail = null;

    const cue = this.segments[index];
    const video = this.getVideoElement();
    if (video && cue) {
      video.currentTime = cue.startSeconds;
      video.playbackRate = this.playbackSpeed;
      if (autoPlay) {
        video.play().catch(() => {});
      }
    }

    this.renderActiveTab();
  }

  private replayCurrentCue(): void {
    const cue = this.getActiveCue();
    const video = this.getVideoElement();
    if (!video || !cue) return;
    video.currentTime = cue.startSeconds;
    video.playbackRate = this.playbackSpeed;
    video.play().catch(() => {});
  }
}
