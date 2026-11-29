import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { YouTubeStudyPanel } from './study-panel.js';
import * as audioRecorder from './audio-recorder.js';
import {
  DEFAULT_SUBTITLE_SETTINGS,
  SUBTITLE_SETTINGS_STORAGE_KEY,
  type SubtitleSettings,
} from './subtitle-settings.js';

interface FakeEvent {
  type: string;
  key?: string;
  target: any;
  defaultPrevented: boolean;
  propagationStopped: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
}

class FakeClassList {
  private readonly tokens = new Set<string>();

  constructor(private readonly onChange: (value: string) => void) {}

  setFromString(value: string) {
    this.tokens.clear();
    value
      .split(/\s+/)
      .filter(Boolean)
      .forEach((t) => this.tokens.add(t));
    this.sync();
  }

  add(...names: string[]) {
    names.forEach((n) => this.tokens.add(n));
    this.sync();
  }

  remove(...names: string[]) {
    names.forEach((n) => this.tokens.delete(n));
    this.sync();
  }

  toggle(name: string, force?: boolean): boolean {
    const shouldAdd = force !== undefined ? force : !this.tokens.has(name);
    if (shouldAdd) {
      this.tokens.add(name);
    } else {
      this.tokens.delete(name);
    }
    this.sync();
    return shouldAdd;
  }

  contains(name: string): boolean {
    return this.tokens.has(name);
  }

  private sync() {
    this.onChange(Array.from(this.tokens).join(' '));
  }
}

class FakeNode {
  parentElement: FakeElement | null = null;
  nodeType = 3;
  protected _text: string;
  constructor(textContent: string = '') {
    this._text = textContent;
  }
  get textContent(): string {
    return this._text;
  }
  set textContent(val: string) {
    this._text = val;
  }
  remove() {
    if (this.parentElement) {
      this.parentElement.removeChild(this);
    }
  }
}

class FakeElement extends FakeNode {
  override nodeType = 1;
  tagName: string;
  id = '';
  type = '';
  title = '';
  placeholder = '';
  value = '';
  min = '';
  max = '';
  step = '';
  selected = false;
  checked = false;
  disabled = false;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  children: FakeNode[] = [];
  offsetParent: any = {};
  offsetHeight = 40;
  clientHeight = 200;
  scrollTop = 0;
  private attrs: Record<string, string> = {};
  private _className = '';
  readonly classList: FakeClassList;
  private listeners = new Map<string, Array<(e: any) => void>>();

  setAttribute(name: string, val: string): void {
    this.attrs[name] = val;
  }

  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  constructor(tagName: string) {
    super('');
    this.tagName = tagName.toUpperCase();
    this.classList = new FakeClassList((val) => {
      this._className = val;
    });
  }

  get className(): string {
    return this._className;
  }

  set className(val: string) {
    this.classList.setFromString(val);
  }

  get firstChild(): FakeNode | null {
    return this.children[0] || null;
  }

  override get textContent(): string {
    if (this.children.length === 0) return this._text;
    return this.children.map((c) => c.textContent).join('');
  }

  override set textContent(val: string) {
    this.children = [];
    this._text = val;
  }

  appendChild(node: FakeNode): FakeNode {
    if (node.parentElement) {
      node.parentElement.removeChild(node);
    }
    node.parentElement = this;
    this.children.push(node);
    return node;
  }

  prepend(node: FakeNode): void {
    if (node.parentElement) {
      node.parentElement.removeChild(node);
    }
    node.parentElement = this;
    this.children.unshift(node);
  }

  removeChild(node: FakeNode): FakeNode {
    const idx = this.children.indexOf(node);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      node.parentElement = null;
    }
    return node;
  }

  replaceChildren(...nodes: FakeNode[]): void {
    this.children.forEach((c) => {
      c.parentElement = null;
    });
    this.children = [];
    super.textContent = '';
    if (
      typeof document !== 'undefined' &&
      (document as any).activeElement &&
      !(document as any).body?.contains((document as any).activeElement)
    ) {
      (document as any).activeElement = null;
    }
    nodes.forEach((n) => this.appendChild(n));
  }

  contains(target: FakeNode | null): boolean {
    if (!target) return false;
    if (target === this) return true;
    return this.children.some((c) => (c instanceof FakeElement ? c.contains(target) : c === target));
  }

  addEventListener(type: string, cb: (e: any) => void): void {
    const list = this.listeners.get(type) || [];
    list.push(cb);
    this.listeners.set(type, list);
  }

  dispatchEvent(event: Partial<FakeEvent> & { type: string }): FakeEvent {
    const evt: FakeEvent = {
      type: event.type,
      key: event.key,
      target: event.target || this,
      defaultPrevented: false,
      propagationStopped: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this.propagationStopped = true;
      },
    };

    let current: FakeElement | null = this;
    while (current && !evt.propagationStopped) {
      const cbs = current.listeners.get(evt.type) || [];
      for (const cb of cbs) {
        cb(evt);
      }
      current = current.parentElement;
    }
    return evt;
  }

  click(): void {
    if (this.disabled) return;
    this.dispatchEvent({ type: 'click', target: this });
  }

  focus(): void {
    if (typeof document !== 'undefined') {
      (document as any).activeElement = this;
    }
  }

  scrollTo(opts: { top?: number }): void {
    if (typeof opts.top === 'number') {
      this.scrollTop = opts.top;
    }
  }

  getBoundingClientRect() {
    return { top: 0, bottom: 40, left: 0, right: 320, width: 320, height: 40 };
  }

  private matches(selector: string): boolean {
    return selector
      .split('.')
      .filter(Boolean)
      .every((cls) => this.classList.contains(cls));
  }

  querySelectorAll(selector: string): FakeElement[] {
    const results: FakeElement[] = [];
    const walk = (el: FakeElement) => {
      for (const child of el.children) {
        if (child instanceof FakeElement) {
          if (child.matches(selector)) {
            results.push(child);
          }
          walk(child);
        }
      }
    };
    walk(this);
    return results;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function createFakeDocument() {
  const body = new FakeElement('body');
  const byId = new Map<string, FakeElement>();

  const findById = (root: FakeElement, id: string): FakeElement | null => {
    if (root.id === id) return root;
    for (const child of root.children) {
      if (child instanceof FakeElement) {
        const found = findById(child, id);
        if (found) return found;
      }
    }
    return null;
  };

  return {
    body,
    activeElement: null as any,
    registerElement(el: FakeElement) {
      if (el.id) byId.set(el.id, el);
    },
    createElement(tag: string) {
      return new FakeElement(tag);
    },
    createTextNode(text: string) {
      return new FakeNode(text);
    },
    getElementById(id: string) {
      return findById(body, id) || byId.get(id) || null;
    },
  };
}

describe('YouTubeStudyPanel', () => {
  let fakeDoc: ReturnType<typeof createFakeDocument>;
  let originalDocument: unknown;
  let originalChrome: unknown;
  let originalFileReader: unknown;
  let mockVideo: any;
  let maskSpy: ReturnType<typeof vi.fn<(masked: boolean) => void>>;
  let settingsChangeSpy: ReturnType<typeof vi.fn<(settings: SubtitleSettings) => void>>;
  let sendMessageMock: ReturnType<typeof vi.fn>;
  let storageStore: Record<string, unknown>;
  let storageChangeListeners: Array<
    (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void
  >;

  const sampleSegments = [
    { index: 0, startSeconds: 1, endSeconds: 5, text: 'The startup needs infrastructure.', translation: 'Khởi nghiệp cần hạ tầng.' },
    { index: 1, startSeconds: 6, endSeconds: 10, text: 'Scale systems quickly.', translation: null },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    originalDocument = (globalThis as any).document;
    originalChrome = (globalThis as any).chrome;
    originalFileReader = (globalThis as any).FileReader;

    fakeDoc = createFakeDocument();
    (globalThis as any).document = fakeDoc;

    sendMessageMock = vi.fn();
    storageStore = {};
    storageChangeListeners = [];
    (globalThis as any).chrome = {
      runtime: {
        lastError: undefined,
        sendMessage: sendMessageMock,
      },
      storage: {
        local: {
          get: vi.fn((keys: string[], cb: (res: Record<string, unknown>) => void) => {
            const out: Record<string, unknown> = {};
            for (const key of keys) {
              if (storageStore[key] !== undefined) out[key] = structuredClone(storageStore[key]);
            }
            cb(out);
          }),
          set: vi.fn((items: Record<string, unknown>, cb?: () => void) => {
            const changes: Record<string, chrome.storage.StorageChange> = {};
            for (const [k, v] of Object.entries(items)) {
              changes[k] = { oldValue: storageStore[k], newValue: structuredClone(v) };
              storageStore[k] = structuredClone(v);
            }
            cb?.();
            storageChangeListeners.forEach((fn) => fn(changes, 'local'));
          }),
        },
        onChanged: {
          addListener: vi.fn((fn) => {
            storageChangeListeners.push(fn);
          }),
          removeListener: vi.fn((fn) => {
            storageChangeListeners = storageChangeListeners.filter((l) => l !== fn);
          }),
        },
      },
    };

    mockVideo = {
      currentTime: 0,
      playbackRate: 1,
      paused: false,
      play: vi.fn().mockResolvedValue(undefined),
      pause: vi.fn(() => {
        mockVideo.paused = true;
      }),
    };

    maskSpy = vi.fn<(masked: boolean) => void>();
    settingsChangeSpy = vi.fn<(settings: SubtitleSettings) => void>();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    (globalThis as any).document = originalDocument;
    (globalThis as any).chrome = originalChrome;
    (globalThis as any).FileReader = originalFileReader;
  });

  function createPanel(): YouTubeStudyPanel {
    const panel = new YouTubeStudyPanel({
      getVideoElement: () => mockVideo,
      onMaskSubtitlesChange: maskSpy,
      onSubtitleSettingsChange: settingsChangeSpy,
    });
    panel.setVideoData({
      videoId: 'vid-123',
      videoTitle: 'Scaling Systems',
      segments: sampleSegments,
      isLoading: false,
    });
    return panel;
  }

  function findButtonByText(root: FakeElement, text: string): FakeElement {
    const btns = root.querySelectorAll('lf-sp-btn')
      .concat(root.querySelectorAll('lf-sp-tab-btn'))
      .concat(root.querySelectorAll('lf-sp-seg-btn'))
      .concat(root.querySelectorAll('lf-sp-icon-btn'));
    const match = btns.find((b) => b.textContent.trim() === text);
    if (!match) {
      throw new Error(`Button "${text}" not found`);
    }
    return match;
  }

  it('should dock inside #secondary-inner when visible and toggle collapse via pill', () => {
    const secondaryInner = new FakeElement('div');
    secondaryInner.id = 'secondary-inner';
    fakeDoc.body.appendChild(secondaryInner);

    const studyPanel = createPanel();
    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;
    const pillEl = fakeDoc.getElementById('linguaflow-study-pill')!;

    expect(panelEl.parentElement).toBe(secondaryInner);
    expect(panelEl.classList.contains('lf-panel-floating')).toBe(false);
    expect(panelEl.style.display).toBe('flex');

    findButtonByText(panelEl, 'Collapse').click();
    expect(panelEl.style.display).toBe('none');
    expect(pillEl.classList.contains('lf-pill-active')).toBe(false);

    pillEl.click();
    expect(panelEl.style.display).toBe('flex');
    expect(pillEl.classList.contains('lf-pill-active')).toBe(true);

    studyPanel.destroy();
  });

  it('should isolate keyboard events inside the panel via stopPropagation', () => {
    const studyPanel = createPanel();
    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;
    const bodyKeySpy = vi.fn();
    fakeDoc.body.addEventListener('keydown', bodyKeySpy);
    fakeDoc.body.addEventListener('keyup', bodyKeySpy);
    fakeDoc.body.addEventListener('keypress', bodyKeySpy);

    findButtonByText(panelEl, 'Dictation').click();
    const inputEl = panelEl.querySelector('lf-dictation-input')!;

    const kd = inputEl.dispatchEvent({ type: 'keydown', key: 'a' });
    const ku = inputEl.dispatchEvent({ type: 'keyup', key: 'a' });
    const kp = panelEl.dispatchEvent({ type: 'keypress', key: ' ' });

    expect(kd.propagationStopped).toBe(true);
    expect(ku.propagationStopped).toBe(true);
    expect(kp.propagationStopped).toBe(true);
    expect(bodyKeySpy).not.toHaveBeenCalled();

    studyPanel.destroy();
  });

  it('should mask YouTube subtitles only while Dictation tab is active, expanded, and not peeking', () => {
    const studyPanel = createPanel();
    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;

    expect(maskSpy).toHaveBeenLastCalledWith(false);

    findButtonByText(panelEl, 'Dictation').click();
    expect(maskSpy).toHaveBeenLastCalledWith(true);

    findButtonByText(panelEl, 'Peek Sub').click();
    expect(maskSpy).toHaveBeenLastCalledWith(false);

    findButtonByText(panelEl, 'Hide Sub').click();
    expect(maskSpy).toHaveBeenLastCalledWith(true);

    findButtonByText(panelEl, 'Collapse').click();
    expect(maskSpy).toHaveBeenLastCalledWith(false);

    fakeDoc.getElementById('linguaflow-study-pill')!.click();
    expect(maskSpy).toHaveBeenLastCalledWith(true);

    findButtonByText(panelEl, 'Shadowing').click();
    expect(maskSpy).toHaveBeenLastCalledWith(false);

    studyPanel.destroy();
  });

  it('should validate dictation keywords, track mistakes, and save session via background message', () => {
    vi.useFakeTimers();
    const studyPanel = createPanel();
    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;

    findButtonByText(panelEl, 'Dictation').click();

    // Empty submission shows validation error
    findButtonByText(panelEl, 'Check (Enter)').click();
    expect(panelEl.querySelector('lf-feedback-error')?.textContent).toContain('Please type the word');

    // Wrong guess increments mistake and replays cue
    const input = panelEl.querySelector('lf-dictation-input')!;
    input.value = 'wrongword';
    input.dispatchEvent({ type: 'input' });
    findButtonByText(panelEl, 'Check (Enter)').click();

    expect(panelEl.querySelector('lf-feedback-error')?.textContent).toContain('not quite right');
    expect(mockVideo.play).toHaveBeenCalled();

    // Fill remaining keyword blanks ('startup', 'needs', 'infrastructure')
    for (const word of ['startup', 'needs', 'infrastructure']) {
      const currentInput = panelEl.querySelector('lf-dictation-input')!;
      currentInput.value = word;
      currentInput.dispatchEvent({ type: 'input' });
      currentInput.dispatchEvent({ type: 'keydown', key: 'Enter' });
    }

    expect(panelEl.querySelector('lf-feedback-success')?.textContent).toContain('Cue completed');

    // Save session triggers RECORD_DICTATION_SESSION
    sendMessageMock.mockImplementation((_msg: any, cb: (res: any) => void) => {
      cb({ ok: true, data: { sessionId: 's-1', accuracyScore: 50 } });
    });

    findButtonByText(panelEl, 'Save Session').click();
    expect(sendMessageMock).toHaveBeenCalledWith(
      {
        action: 'RECORD_DICTATION_SESSION',
        payload: expect.objectContaining({
          videoId: 'vid-123',
          completedSegments: 1,
          totalSegments: 2,
          accuracyScore: 50,
          mistakesCount: 1,
        }),
      },
      expect.any(Function),
    );
    expect(panelEl.querySelector('lf-status-ok')?.textContent).toContain('Session saved!');

    studyPanel.destroy();
  });

  it('should support Full Sentence dictation diffing and mode switching', () => {
    const studyPanel = createPanel();
    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;

    findButtonByText(panelEl, 'Dictation').click();
    findButtonByText(panelEl, 'Full Sentence').click();

    const input = panelEl.querySelector('lf-dictation-input')!;
    input.value = 'The startup need infrastructure';
    input.dispatchEvent({ type: 'input' });
    findButtonByText(panelEl, 'Check (Enter)').click();

    expect(panelEl.querySelector('lf-feedback-error')?.textContent).toContain('Found 1 mismatch');
    expect(panelEl.querySelector('lf-pill-wrong')?.textContent).toContain('need');

    studyPanel.destroy();
  });

  it('should execute Shadowing countdown, recording, evaluation, and handle UNAUTHORIZED', async () => {
    vi.useFakeTimers();

    class MockFileReader {
      result = 'data:audio/webm;base64,MOCKAUDIO';
      error = null;
      onloadend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(_blob: Blob) {
        this.onloadend?.();
      }
    }
    (globalThis as any).FileReader = MockFileReader;

    const mockStop = vi.fn().mockResolvedValue(new Blob(['audio'], { type: 'audio/webm' }));
    const mockCancel = vi.fn();
    vi.spyOn(audioRecorder, 'startMicRecording').mockResolvedValue({
      stop: mockStop,
      cancel: mockCancel,
      mimeType: 'audio/webm',
    });

    sendMessageMock.mockImplementation((_msg: any, cb: (res: any) => void) => {
      cb({
        ok: true,
        data: {
          overallScore: 93,
          transcribedText: 'The startup needs infrastructure.',
          wordsEvaluation: [
            { word: 'The', status: 'correct', phonemeFeedback: null },
            { word: 'infrastructure', status: 'minor_error', phonemeFeedback: 'Stress 1st syllable' },
          ],
          generalTips: 'Strong pacing!',
        },
      });
    });

    const studyPanel = createPanel();
    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;

    findButtonByText(panelEl, 'Shadowing').click();
    findButtonByText(panelEl, 'Record').click();

    // Advance 3s countdown
    await vi.advanceTimersByTimeAsync(3000);
    expect(audioRecorder.startMicRecording).toHaveBeenCalledTimes(1);

    // Stop & Evaluate
    findButtonByText(panelEl, 'Stop & Evaluate').click();
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(sendMessageMock).toHaveBeenCalledWith(
      {
        action: 'SHADOWING_EVALUATE',
        payload: {
          targetText: 'The startup needs infrastructure.',
          userAudioBase64: 'data:audio/webm;base64,MOCKAUDIO',
          userTranscript: '',
          videoId: 'vid-123',
          segmentIndex: 0,
        },
      },
      expect.any(Function),
    );
    expect(panelEl.querySelector('lf-sp-score-num')?.textContent).toBe('93/100');
    expect(panelEl.querySelector('lf-sp-tips-box')?.textContent).toBe('Strong pacing!');

    // Now simulate UNAUTHORIZED on second attempt
    sendMessageMock.mockImplementation((_msg: any, cb: (res: any) => void) => {
      cb({ ok: false, code: 'UNAUTHORIZED', error: 'Log in via LinguaFlow extension popup to continue.' });
    });

    findButtonByText(panelEl, 'Record').click();
    await vi.advanceTimersByTimeAsync(3000);
    findButtonByText(panelEl, 'Stop & Evaluate').click();
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(panelEl.querySelector('lf-sp-auth-banner')?.style.display).toBe('flex');
    expect(panelEl.querySelector('lf-feedback-error')?.textContent).toContain(
      'Please log in via the LinguaFlow extension popup',
    );

    studyPanel.destroy();
  });

  it('should reveal progressive hints and full sentence on Hint and Reveal clicks', () => {
    const studyPanel = createPanel();
    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;

    findButtonByText(panelEl, 'Dictation').click();
    findButtonByText(panelEl, 'Hint').click();
    const input = panelEl.querySelector('lf-dictation-input')!;
    expect(input.value).toBe('s');

    findButtonByText(panelEl, 'Hint').click();
    expect(panelEl.querySelector('lf-dictation-input')?.value).toBe('st');

    findButtonByText(panelEl, 'Reveal').click();
    expect(panelEl.querySelector('lf-sp-revealed-text')?.textContent).toBe(
      'The startup needs infrastructure.',
    );

    studyPanel.destroy();
  });

  it('should retain focus on dictation input after solving a keyword blank when value resets to empty', async () => {
    const studyPanel = createPanel();
    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;

    findButtonByText(panelEl, 'Dictation').click();
    const initialInput = panelEl.querySelector('lf-dictation-input')!;
    initialInput.focus();
    expect(fakeDoc.activeElement).toBe(initialInput);

    initialInput.value = 'startup';
    initialInput.dispatchEvent({ type: 'input' });
    initialInput.dispatchEvent({ type: 'keydown', key: 'Enter' });

    await Promise.resolve();

    const nextInput = panelEl.querySelector('lf-dictation-input')!;
    expect(nextInput).not.toBe(initialInput);
    expect(nextInput.value).toBe('');
    expect(nextInput.disabled).toBe(false);
    expect(fakeDoc.activeElement).toBe(nextInput);

    studyPanel.destroy();
  });

  it('should ignore stale SHADOWING_EVALUATE callback after jumping to another cue', async () => {
    vi.useFakeTimers();

    class MockFileReader {
      result = 'data:audio/webm;base64,MOCKAUDIO';
      error = null;
      onloadend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(_blob: Blob) {
        this.onloadend?.();
      }
    }
    (globalThis as any).FileReader = MockFileReader;

    vi.spyOn(audioRecorder, 'startMicRecording').mockResolvedValue({
      stop: vi.fn().mockResolvedValue(new Blob(['audio'], { type: 'audio/webm' })),
      cancel: vi.fn(),
      mimeType: 'audio/webm',
    });

    let pendingEvalCallback: ((res: any) => void) | null = null;
    sendMessageMock.mockImplementation((_msg: any, cb: (res: any) => void) => {
      pendingEvalCallback = cb;
    });

    const studyPanel = createPanel();
    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;

    findButtonByText(panelEl, 'Shadowing').click();
    findButtonByText(panelEl, 'Record').click();
    await vi.advanceTimersByTimeAsync(3000);

    findButtonByText(panelEl, 'Stop & Evaluate').click();
    await Promise.resolve();
    await Promise.resolve();

    expect(pendingEvalCallback).not.toBeNull();

    // Jump to cue 1 while evaluation for cue 0 is still in flight
    findButtonByText(panelEl, 'Next').click();
    expect(panelEl.querySelector('lf-sp-target-text')?.textContent).toBe('Scale systems quickly.');

    // Resolve stale cue 0 callback
    pendingEvalCallback!({
      ok: true,
      data: {
        overallScore: 95,
        transcribedText: 'The startup needs infrastructure.',
        wordsEvaluation: [{ word: 'The', status: 'correct', phonemeFeedback: null }],
        generalTips: 'Stale feedback from cue 0',
      },
    });

    expect(panelEl.querySelector('lf-sp-score-num')).toBeNull();
    expect(panelEl.querySelector('lf-sp-tips-box')).toBeNull();

    studyPanel.destroy();
  });

  it('should cancel resolved mic handle immediately if tab switches while getUserMedia is pending', async () => {
    vi.useFakeTimers();

    let resolveMic!: (handle: audioRecorder.MicRecordingHandle) => void;
    const pendingMicPromise = new Promise<audioRecorder.MicRecordingHandle>((resolve) => {
      resolveMic = resolve;
    });
    vi.spyOn(audioRecorder, 'startMicRecording').mockReturnValue(pendingMicPromise);

    const studyPanel = createPanel();
    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;

    findButtonByText(panelEl, 'Shadowing').click();
    findButtonByText(panelEl, 'Record').click();

    // Finish 3s countdown so beginMicCapture awaits pendingMicPromise
    await vi.advanceTimersByTimeAsync(3000);
    expect(audioRecorder.startMicRecording).toHaveBeenCalledTimes(1);

    // User switches tab before mic permission resolves
    findButtonByText(panelEl, 'Script').click();

    const lateCancelSpy = vi.fn();
    resolveMic({
      stop: vi.fn(),
      cancel: lateCancelSpy,
      mimeType: 'audio/webm',
    });

    await Promise.resolve();
    await Promise.resolve();

    expect(lateCancelSpy).toHaveBeenCalledTimes(1);
    expect(panelEl.querySelector('lf-sp-recording-banner')).toBeNull();

    studyPanel.destroy();
  });

  it('should highlight the newest overlapping ASR cue in Script tab on onVideoTimeUpdate', () => {
    const studyPanel = new YouTubeStudyPanel({
      getVideoElement: () => mockVideo,
      onMaskSubtitlesChange: maskSpy,
    });
    studyPanel.setVideoData({
      videoId: 'asr-overlap',
      videoTitle: 'ASR Overlap Test',
      segments: [
        { index: 0, startSeconds: 25, endSeconds: 28.5, text: 'First overlapping cue', translation: 'Câu 1' },
        { index: 1, startSeconds: 27, endSeconds: 30.5, text: 'Second overlapping cue', translation: 'Câu 2' },
        { index: 2, startSeconds: 28, endSeconds: 32, text: 'Newest active cue', translation: 'Câu 3' },
      ],
      isLoading: false,
    });

    studyPanel.onVideoTimeUpdate(28.0);

    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;
    const rows = panelEl.querySelectorAll('lf-sp-cue-row');
    expect(rows.length).toBe(3);
    expect(rows[0].classList.contains('lf-cue-active')).toBe(false);
    expect(rows[1].classList.contains('lf-cue-active')).toBe(false);
    expect(rows[2].classList.contains('lf-cue-active')).toBe(true);

    studyPanel.destroy();
  });

  it('toggles Subtitle Settings view via ⚙ button while preserving active tab and dictation progress', async () => {
    const studyPanel = createPanel();
    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;

    // Switch to Dictation tab and advance a keyword blank to create in-progress state
    findButtonByText(panelEl, 'Dictation').click();
    const input = panelEl.querySelector('lf-dictation-input')!;
    input.value = 'startup';
    input.dispatchEvent({ type: 'input' });
    input.dispatchEvent({ type: 'keydown', key: 'Enter' });
    expect(panelEl.querySelector('lf-pill-correct')?.textContent).toBe('startup ✓');

    const settingsBtn = panelEl.querySelector('lf-sp-settings-btn')!;
    expect(settingsBtn.getAttribute('aria-label')).toBe('Subtitle Settings');
    expect(settingsBtn.getAttribute('aria-pressed')).toBe('false');
    expect(settingsBtn.classList.contains('lf-btn-active')).toBe(false);

    // Open settings view
    settingsBtn.click();
    expect(settingsBtn.getAttribute('aria-pressed')).toBe('true');
    expect(settingsBtn.classList.contains('lf-btn-active')).toBe(true);
    expect(panelEl.querySelector('lf-sp-settings-view')).not.toBeNull();
    expect(panelEl.querySelector('lf-sp-settings-title')?.textContent).toBe('Tùy chỉnh phụ đề');

    // Close settings via "Quay lại" button -> returns to Dictation tab with progress intact
    findButtonByText(panelEl, 'Quay lại').click();
    expect(settingsBtn.getAttribute('aria-pressed')).toBe('false');
    expect(settingsBtn.classList.contains('lf-btn-active')).toBe(false);
    expect(panelEl.querySelector('lf-sp-settings-view')).toBeNull();
    expect(panelEl.querySelector('lf-pill-correct')?.textContent).toBe('startup ✓');

    // Re-open settings and toggle closed with ⚙ button
    settingsBtn.click();
    expect(panelEl.querySelector('lf-sp-settings-view')).not.toBeNull();
    settingsBtn.click();
    expect(panelEl.querySelector('lf-sp-settings-view')).toBeNull();
    expect(panelEl.querySelector('lf-pill-correct')?.textContent).toBe('startup ✓');

    studyPanel.destroy();
    expect(storageChangeListeners.length).toBe(0);
  });

  it('updates readouts, previews instantaneously, persists patches, and resets to defaults in Subtitle Settings', async () => {
    storageStore[SUBTITLE_SETTINGS_STORAGE_KEY] = {
      ...DEFAULT_SUBTITLE_SETTINGS,
      primaryFontSize: 22,
      bgOpacity: 75,
    };

    const studyPanel = createPanel();
    await Promise.resolve();
    await Promise.resolve();

    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;
    panelEl.querySelector('lf-sp-settings-btn')!.click();

    const findSettingEl = (key: string) => {
      const all = panelEl
        .querySelectorAll('lf-sp-setting-select')
        .concat(panelEl.querySelectorAll('lf-sp-setting-range'))
        .concat(panelEl.querySelectorAll('lf-sp-setting-color'));
      const found = all.find((node) => node.dataset.setting === key);
      if (!found) throw new Error(`Setting control "${key}" not found`);
      return found;
    };

    const displaySelect = findSettingEl('displayMode');
    const primarySizeRange = findSettingEl('primaryFontSize');
    const secondarySizeRange = findSettingEl('secondaryFontSize');
    const primaryColorInput = findSettingEl('primaryColor');
    const secondaryColorInput = findSettingEl('secondaryColor');
    const bgOpacityRange = findSettingEl('bgOpacity');
    const bottomOffsetRange = findSettingEl('bottomOffset');
    const maxWidthRange = findSettingEl('maxWidth');

    expect(primarySizeRange.value).toBe('22');
    expect(bgOpacityRange.value).toBe('75');

    // Keyboard events inside settings controls must not bubble to YouTube document
    const bodyKeySpy = vi.fn();
    fakeDoc.body.addEventListener('keydown', bodyKeySpy);
    primarySizeRange.dispatchEvent({ type: 'keydown', key: 'ArrowRight' });
    displaySelect.dispatchEvent({ type: 'keydown', key: 'a' });
    expect(bodyKeySpy).not.toHaveBeenCalled();

    // 1. Change Display Mode
    displaySelect.value = 'primary_only';
    displaySelect.dispatchEvent({ type: 'change' });
    expect(settingsChangeSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ displayMode: 'primary_only' }),
    );

    // 2. Drag Primary Font Size slider (DOM node must remain intact across input events)
    primarySizeRange.value = '30';
    primarySizeRange.dispatchEvent({ type: 'input' });
    expect(findSettingEl('primaryFontSize')).toBe(primarySizeRange);
    expect(primarySizeRange.parentElement?.querySelector('lf-sp-setting-value')?.textContent).toBe(
      '30px',
    );
    expect(settingsChangeSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ primaryFontSize: 30 }),
    );

    // 3. Drag Secondary Font Size, BG Opacity, Bottom Offset, Max Width, and Color Pickers
    secondarySizeRange.value = '18';
    secondarySizeRange.dispatchEvent({ type: 'input' });
    expect(
      secondarySizeRange.parentElement?.querySelector('lf-sp-setting-value')?.textContent,
    ).toBe('18px');

    primaryColorInput.value = '#38bdf8';
    primaryColorInput.dispatchEvent({ type: 'input' });
    expect(
      primaryColorInput.parentElement?.querySelector('lf-sp-setting-value')?.textContent,
    ).toBe('#38bdf8');

    secondaryColorInput.value = '#fef08a';
    secondaryColorInput.dispatchEvent({ type: 'input' });
    expect(
      secondaryColorInput.parentElement?.querySelector('lf-sp-setting-value')?.textContent,
    ).toBe('#fef08a');

    bgOpacityRange.value = '55';
    bgOpacityRange.dispatchEvent({ type: 'input' });
    expect(bgOpacityRange.parentElement?.querySelector('lf-sp-setting-value')?.textContent).toBe(
      '55%',
    );

    bottomOffsetRange.value = '110';
    bottomOffsetRange.dispatchEvent({ type: 'input' });
    expect(
      bottomOffsetRange.parentElement?.querySelector('lf-sp-setting-value')?.textContent,
    ).toBe('110px');

    maxWidthRange.value = '72';
    maxWidthRange.dispatchEvent({ type: 'input' });
    expect(maxWidthRange.parentElement?.querySelector('lf-sp-setting-value')?.textContent).toBe(
      '72%',
    );

    // Allow serialized writeQueue to flush all queued writes
    await vi.waitFor(() => {
      expect(storageStore[SUBTITLE_SETTINGS_STORAGE_KEY]).toEqual({
        displayMode: 'primary_only',
        primaryFontSize: 30,
        secondaryFontSize: 18,
        primaryColor: '#38bdf8',
        secondaryColor: '#fef08a',
        bgOpacity: 55,
        bottomOffset: 110,
        maxWidth: 72,
      });
    });

    // 4. Reset to Default restores DEFAULT_SUBTITLE_SETTINGS in UI, preview, and storage
    findButtonByText(panelEl, 'Khôi phục mặc định').click();
    expect(displaySelect.value).toBe(DEFAULT_SUBTITLE_SETTINGS.displayMode);
    expect(primarySizeRange.value).toBe(String(DEFAULT_SUBTITLE_SETTINGS.primaryFontSize));
    expect(primarySizeRange.parentElement?.querySelector('lf-sp-setting-value')?.textContent).toBe(
      `${DEFAULT_SUBTITLE_SETTINGS.primaryFontSize}px`,
    );
    expect(primaryColorInput.value).toBe(DEFAULT_SUBTITLE_SETTINGS.primaryColor);
    expect(settingsChangeSpy).toHaveBeenLastCalledWith(DEFAULT_SUBTITLE_SETTINGS);

    await vi.waitFor(() => {
      expect(storageStore[SUBTITLE_SETTINGS_STORAGE_KEY]).toEqual(DEFAULT_SUBTITLE_SETTINGS);
    });

    studyPanel.destroy();
  });

  it('handles Extension context invalidated errors gracefully during Dictation save and Shadowing evaluate', async () => {
    vi.useFakeTimers();

    class MockFileReader {
      result = 'data:audio/webm;base64,MOCKAUDIO';
      error = null;
      onloadend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(_blob: Blob) {
        this.onloadend?.();
      }
    }
    (globalThis as any).FileReader = MockFileReader;

    vi.spyOn(audioRecorder, 'startMicRecording').mockResolvedValue({
      stop: vi.fn().mockResolvedValue(new Blob(['audio'], { type: 'audio/webm' })),
      cancel: vi.fn(),
      mimeType: 'audio/webm',
    });

    sendMessageMock.mockImplementation(() => {
      throw new Error('Extension context invalidated.');
    });

    const studyPanel = createPanel();
    const panelEl = fakeDoc.getElementById('linguaflow-study-panel')!;

    // Dictation Save Session does not throw when sendMessage throws
    findButtonByText(panelEl, 'Dictation').click();
    expect(() => findButtonByText(panelEl, 'Save Session').click()).not.toThrow();
    expect(panelEl.querySelector('lf-sp-save-status')?.textContent).toContain(
      'Refresh this page (F5)',
    );

    // Shadowing Evaluate does not throw when sendMessage throws
    findButtonByText(panelEl, 'Shadowing').click();
    findButtonByText(panelEl, 'Record').click();
    await vi.advanceTimersByTimeAsync(3000);
    expect(() => findButtonByText(panelEl, 'Stop & Evaluate').click()).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();

    expect(panelEl.querySelector('lf-sp-feedback')?.textContent).toContain('Refresh this page (F5)');

    studyPanel.destroy();
  });
});
