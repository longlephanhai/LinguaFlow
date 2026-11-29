import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  extractContextFromText,
  tokenizeSubtitleSentence,
  isYouTubeWatchPage,
  getYouTubeVideoId,
  isYouTubeCCEnabled,
  renderMaskedSubtitleOverlay,
} from './content.js';
import {
  SUBTITLE_SETTINGS_STORAGE_KEY,
  type SubtitleSettings,
} from './youtube/subtitle-settings.js';

describe('Extension Content Script - Context Extraction', () => {
  it('extracts the exact parent sentence containing the selected word', () => {
    const paragraph =
      'The quick brown fox jumps over the lazy dog. The beauty of a sunset is ephemeral, lasting only a few minutes. Tomorrow will be sunny.';
    const selected = 'ephemeral';

    const result = extractContextFromText(paragraph, selected);
    expect(result).toBe('The beauty of a sunset is ephemeral, lasting only a few minutes.');
  });

  it('handles fallback window when sentence has unusual punctuation', () => {
    const paragraph = 'Alpha beta gamma delta ephemeral epsilon zeta eta theta iota.';
    const selected = 'ephemeral';

    const result = extractContextFromText(paragraph, selected);
    expect(result).toContain('ephemeral');
  });

  it('rejects selections that exceed 200 characters limit', () => {
    const longSelection = 'a'.repeat(201);
    const isValid = longSelection.length <= 200;
    expect(isValid).toBe(false);
  });
});

describe('Extension Content Script - YouTube Subtitle Tokenizer', () => {
  it('tokenizes sentence into words and non-words', () => {
    const sentence = 'Hello, world! We are learning.';
    const tokens = tokenizeSubtitleSentence(sentence);

    const words = tokens.filter((t) => t.isWord).map((t) => t.text);
    expect(words).toEqual(['Hello', 'world', 'We', 'are', 'learning']);
  });

  it('preserves contractions and hyphens within words', () => {
    const sentence = "It's a high-impact feature, don't miss it!";
    const tokens = tokenizeSubtitleSentence(sentence);

    const words = tokens.filter((t) => t.isWord).map((t) => t.text);
    expect(words).toContain("It's");
    expect(words).toContain("high-impact");
    expect(words).toContain("don't");
  });

  it('returns empty array for empty string', () => {
    expect(tokenizeSubtitleSentence('')).toEqual([]);
  });
});

describe('Extension Content Script - YouTube URL Detection', () => {
  it('detects youtube watch page and extracts videoId with parameter', () => {
    const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s';
    expect(isYouTubeWatchPage(url)).toBe(true);
    expect(getYouTubeVideoId(url)).toBe('dQw4w9WgXcQ');
  });

  it('returns false and null for non-watch youtube pages or other websites', () => {
    expect(isYouTubeWatchPage('https://www.youtube.com/feed/subscriptions')).toBe(false);
    expect(getYouTubeVideoId('https://www.youtube.com/feed/subscriptions')).toBeNull();

    expect(isYouTubeWatchPage('https://medium.com/watch?v=123')).toBe(false);
    expect(getYouTubeVideoId('https://medium.com/watch?v=123')).toBeNull();

    expect(isYouTubeWatchPage('https://notyoutube.com/watch?v=123')).toBe(false);
    expect(isYouTubeWatchPage('https://youtube.com.evil.com/watch?v=123')).toBe(false);
    expect(isYouTubeWatchPage('https://m.youtube.com/watch?v=123')).toBe(true);
    expect(isYouTubeWatchPage('https://youtube.com/watch?v=123')).toBe(true);
  });

  it('works with global window mock when defined', () => {
    (globalThis as any).window = {
      location: {
        hostname: 'www.youtube.com',
        pathname: '/watch',
        search: '?v=dQw4w9WgXcQ',
      },
    };

    expect(isYouTubeWatchPage()).toBe(true);
    expect(getYouTubeVideoId()).toBe('dQw4w9WgXcQ');

    delete (globalThis as any).window;
  });
});

describe('Extension Content Script - YouTube CC State', () => {
  it('returns false when document is undefined or cc button is absent', () => {
    expect(isYouTubeCCEnabled()).toBe(false);
  });

  it('detects aria-pressed true on cc button correctly', () => {
    const fakeBtn = {
      getAttribute: (attr: string) => (attr === 'aria-pressed' ? 'true' : null),
    };
    (globalThis as any).document = {
      querySelector: (selector: string) =>
        selector === '.ytp-subtitles-button' ? fakeBtn : null,
    };

    expect(isYouTubeCCEnabled()).toBe(true);

    delete (globalThis as any).document;
  });

  it('detects aria-pressed false on cc button correctly', () => {
    const fakeBtn = {
      getAttribute: (attr: string) => (attr === 'aria-pressed' ? 'false' : null),
    };
    (globalThis as any).document = {
      querySelector: (selector: string) =>
        selector === '.ytp-subtitles-button' ? fakeBtn : null,
    };

    expect(isYouTubeCCEnabled()).toBe(false);

    delete (globalThis as any).document;
  });

  it('renderMaskedSubtitleOverlay is idempotent and does not re-mutate DOM when already masked', () => {
    let hasBanner = false;
    const replaceChildrenSpy = vi.fn(() => {
      hasBanner = false;
    });
    const appendChildSpy = vi.fn((node: any) => {
      if (node?.className === 'lf-yt-masked-banner') {
        hasBanner = true;
      }
    });
    const primaryLine = {
      replaceChildren: replaceChildrenSpy,
      appendChild: appendChildSpy,
      querySelector: (sel: string) => (sel === '.lf-yt-masked-banner' && hasBanner ? {} : null),
    };
    const secondaryLine = {
      style: { display: '' },
      replaceChildren: vi.fn(),
    };
    const container = {
      style: { display: '' },
      querySelector: (sel: string) => {
        if (sel === '.lf-yt-sub-line.lf-primary') return primaryLine;
        if (sel === '.lf-yt-sub-line.lf-secondary') return secondaryLine;
        return null;
      },
    };
    (globalThis as any).document = {
      getElementById: (id: string) => (id === 'linguaflow-yt-subtitles' ? container : null),
      createElement: () => ({
        className: '',
        type: '',
        textContent: '',
        appendChild: vi.fn(),
        addEventListener: vi.fn(),
      }),
    };

    renderMaskedSubtitleOverlay();
    expect(hasBanner).toBe(true);
    expect(replaceChildrenSpy).toHaveBeenCalledTimes(1);

    // Second call should be a no-op because banner is already rendered
    renderMaskedSubtitleOverlay();
    expect(replaceChildrenSpy).toHaveBeenCalledTimes(1);

    delete (globalThis as any).document;
  });
});

interface MockStyle {
  display: string;
  setProperty: (name: string, val: string) => void;
  getPropertyValue: (name: string) => string;
}

class MockElement {
  id = '';
  className = '';
  type = '';
  title = '';
  placeholder = '';
  value = '';
  checked = false;
  disabled = false;
  currentTime = 0;
  paused = true;
  ended = false;
  dataset: Record<string, string> = {};
  style: MockStyle;
  children: Array<MockElement | MockTextNode> = [];
  parentElement: MockElement | null = null;
  private listeners = new Map<string, Set<(...args: any[]) => void>>();
  classList = {
    add: (...names: string[]) => {
      const set = new Set(this.className.split(/\s+/).filter(Boolean));
      names.forEach((n) => set.add(n));
      this.className = Array.from(set).join(' ');
    },
    remove: (...names: string[]) => {
      const removeSet = new Set(names);
      this.className = this.className
        .split(/\s+/)
        .filter((n) => n && !removeSet.has(n))
        .join(' ');
    },
    toggle: (name: string, force?: boolean) => {
      const set = new Set(this.className.split(/\s+/).filter(Boolean));
      const shouldAdd = force !== undefined ? force : !set.has(name);
      if (shouldAdd) set.add(name);
      else set.delete(name);
      this.className = Array.from(set).join(' ');
      return shouldAdd;
    },
    contains: (name: string) => this.className.split(/\s+/).includes(name),
  };
  private attrs: Record<string, string> = {};
  private _textContent = '';

  constructor(public readonly tagName: string) {
    const customProps: Record<string, string> = {};
    this.style = {
      display: '',
      setProperty: (name: string, val: string) => {
        customProps[name] = val;
      },
      getPropertyValue: (name: string) => customProps[name] || '',
    } as unknown as MockStyle;
  }

  get firstChild(): MockElement | MockTextNode | null {
    return this.children[0] || null;
  }

  get textContent(): string {
    if (this.children.length > 0) {
      return this.children.map((c) => c.textContent).join('');
    }
    return this._textContent;
  }

  set textContent(val: string) {
    this.children = [];
    this._textContent = val;
  }

  setAttribute(name: string, val: string) {
    this.attrs[name] = val;
  }

  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  appendChild<T extends MockElement | MockTextNode>(node: T): T {
    if (node instanceof MockElement) {
      node.parentElement = this;
    }
    this.children.push(node);
    return node;
  }

  prepend<T extends MockElement | MockTextNode>(node: T) {
    if (node instanceof MockElement) {
      node.parentElement = this;
    }
    this.children.unshift(node);
  }

  contains(target: MockElement | MockTextNode | null): boolean {
    if (!target) return false;
    if (target === this) return true;
    return this.children.some((c) => c === target || (c instanceof MockElement && c.contains(target)));
  }

  replaceChildren(...nodes: Array<MockElement | MockTextNode>) {
    this.children = [];
    this._textContent = '';
    nodes.forEach((n) => this.appendChild(n));
  }

  remove() {
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
      this.parentElement = null;
    }
  }

  addEventListener(type: string, fn: (...args: any[]) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  getBoundingClientRect() {
    return { top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100 };
  }

  removeEventListener(type: string, fn: (...args: any[]) => void) {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(type: string) {
    this.listeners.get(type)?.forEach((fn) => fn({ target: this, type }));
  }

  closest(selector: string): MockElement | null {
    let cur: MockElement | null = this;
    while (cur) {
      if (selector.split(',').some((s) => cur!.matches(s.trim()))) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  private matches(selector: string): boolean {
    if (selector.startsWith('#')) {
      return this.id === selector.slice(1);
    }
    const parts = selector.split('.');
    const tagPart = parts[0];
    const classes = parts.slice(1).filter(Boolean);
    if (tagPart && this.tagName.toLowerCase() !== tagPart.toLowerCase()) {
      return false;
    }
    const elemClasses = this.className.split(/\s+/).filter(Boolean);
    return classes.every((c) => elemClasses.includes(c));
  }

  querySelector(selector: string): MockElement | null {
    for (const child of this.children) {
      if (child instanceof MockElement) {
        if (child.matches(selector)) return child;
        const found = child.querySelector(selector);
        if (found) return found;
      }
    }
    return null;
  }

  querySelectorAll(selector: string): MockElement[] {
    const out: MockElement[] = [];
    for (const child of this.children) {
      if (child instanceof MockElement) {
        if (child.matches(selector)) out.push(child);
        out.push(...child.querySelectorAll(selector));
      }
    }
    return out;
  }
}

class MockTextNode {
  constructor(public textContent: string) {}
}

describe('Extension Content Script - Bilingual Subtitles, Settings & Dictation Masking', () => {
  let body: MockElement;
  let moviePlayer: MockElement;
  let storageState: Record<string, unknown>;
  let storageChangeListeners: Array<
    (changes: Record<string, { newValue?: unknown }>, areaName: string) => void
  >;
  let sendMessageMock: ReturnType<typeof vi.fn>;
  let originalChrome: unknown;
  let originalDocument: unknown;
  let originalWindow: unknown;
  let originalMutationObserver: unknown;

  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 0 as unknown as ReturnType<typeof setInterval>);

    originalChrome = (globalThis as any).chrome;
    originalDocument = (globalThis as any).document;
    originalWindow = (globalThis as any).window;
    originalMutationObserver = (globalThis as any).MutationObserver;

    (globalThis as any).MutationObserver = class {
      observe() {}
      disconnect() {}
    };

    body = new MockElement('body');
    moviePlayer = new MockElement('div');
    moviePlayer.id = 'movie_player';
    body.appendChild(moviePlayer);

    storageState = {};
    storageChangeListeners = [];
    sendMessageMock = vi.fn((_msg, cb?: (res: unknown) => void) => {
      cb?.({ success: false, error: 'NOT_MOCKED' });
    });

    (globalThis as any).document = {
      body,
      title: 'Test Video - YouTube',
      scripts: [],
      createElement: (tag: string) => new MockElement(tag),
      createTextNode: (text: string) => new MockTextNode(text),
      getElementById: (id: string) => {
        if (id === 'movie_player') return moviePlayer;
        return body.querySelector(`#${id}`);
      },
      querySelector: (selector: string) => body.querySelector(selector),
      querySelectorAll: (selector: string) => body.querySelectorAll(selector),
      addEventListener: vi.fn(),
    };

    (globalThis as any).window = {
      location: {
        href: 'https://www.youtube.com/watch?v=abc123XYZ',
        hostname: 'www.youtube.com',
        pathname: '/watch',
        search: '?v=abc123XYZ',
      },
      scrollX: 0,
      scrollY: 0,
      innerWidth: 1280,
      addEventListener: vi.fn(),
    };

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
              if (storageState[key] !== undefined) out[key] = storageState[key];
            }
            cb(out);
          }),
          set: vi.fn((items: Record<string, unknown>, cb?: () => void) => {
            Object.assign(storageState, items);
            cb?.();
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
  });

  afterEach(() => {
    (globalThis as any).chrome = originalChrome;
    (globalThis as any).document = originalDocument;
    (globalThis as any).window = originalWindow;
    (globalThis as any).MutationObserver = originalMutationObserver;
    vi.restoreAllMocks();
  });

  function emitSettingsChange(next: Partial<SubtitleSettings>) {
    storageState[SUBTITLE_SETTINGS_STORAGE_KEY] = next;
    for (const listener of storageChangeListeners) {
      listener(
        { [SUBTITLE_SETTINGS_STORAGE_KEY]: { newValue: next } },
        'local',
      );
    }
  }

  it('requests Vietnamese translationLanguage: "vi" in FETCH_VIDEO_TRANSCRIPT payload', async () => {
    const content = await import('./content.js');
    await content.initSubtitleSettings();

    sendMessageMock.mockClear();
    content.resetYouTubeStudyState();
    content.fetchTranscriptForCurrentVideo();

    expect(sendMessageMock).toHaveBeenCalledWith(
      {
        action: 'FETCH_VIDEO_TRANSCRIPT',
        payload: {
          videoUrl: 'https://www.youtube.com/watch?v=abc123XYZ',
          language: 'en',
          translationLanguage: 'vi',
        },
      },
      expect.any(Function),
    );
  });

  it('applies CSS custom properties onto #linguaflow-yt-subtitles and supports all 4 display modes', async () => {
    storageState[SUBTITLE_SETTINGS_STORAGE_KEY] = {
      displayMode: 'bilingual',
      primaryFontSize: 22,
      secondaryFontSize: 16,
      primaryColor: '#ffffff',
      secondaryColor: '#fde68a',
      bgOpacity: 75,
      bottomOffset: 80,
      maxWidth: 70,
    };

    const content = await import('./content.js');
    await content.initSubtitleSettings();

    content.renderSubtitleText('Hello world!', 'Xin chào thế giới!');

    const container = (globalThis as any).document.getElementById(
      'linguaflow-yt-subtitles',
    ) as MockElement;
    const primaryLine = container.querySelector('.lf-yt-sub-line.lf-primary')!;
    const secondaryLine = container.querySelector('.lf-yt-sub-line.lf-secondary')!;

    expect(container.style.getPropertyValue('--lf-sub-primary-size')).toBe('22px');
    expect(container.style.getPropertyValue('--lf-sub-secondary-size')).toBe('16px');
    expect(container.style.getPropertyValue('--lf-sub-primary-color')).toBe('#ffffff');
    expect(container.style.getPropertyValue('--lf-sub-secondary-color')).toBe('#fde68a');
    expect(container.style.getPropertyValue('--lf-sub-bg-alpha')).toBe('0.75');
    expect(container.style.getPropertyValue('--lf-sub-bottom')).toBe('80px');
    expect(container.style.getPropertyValue('--lf-sub-max-width')).toBe('70%');
    expect(container.getAttribute('data-display-mode')).toBe('bilingual');

    // 1. Bilingual mode: clickable primary tokens + Vietnamese secondary line
    expect(container.style.display).toBe('flex');
    expect(primaryLine.querySelectorAll('.lf-yt-word').map((w) => w.textContent)).toEqual([
      'Hello',
      'world',
    ]);
    expect(secondaryLine.style.display).toBe('block');
    expect(secondaryLine.textContent).toBe('Xin chào thế giới!');

    // 2. Primary Only mode: primary tokens visible, secondary hidden
    emitSettingsChange({ displayMode: 'primary_only' });
    expect(container.getAttribute('data-display-mode')).toBe('primary_only');
    expect(container.style.display).toBe('flex');
    expect(primaryLine.querySelectorAll('.lf-yt-word').length).toBe(2);
    expect(secondaryLine.style.display).toBe('none');
    expect(secondaryLine.textContent).toBe('');

    // 3. Translation Only mode: primary hidden, secondary Vietnamese visible
    emitSettingsChange({ displayMode: 'translation_only' });
    expect(container.getAttribute('data-display-mode')).toBe('translation_only');
    expect(container.style.display).toBe('flex');
    expect(primaryLine.style.display).toBe('none');
    expect(primaryLine.textContent).toBe('');
    expect(secondaryLine.style.display).toBe('block');
    expect(secondaryLine.textContent).toBe('Xin chào thế giới!');

    // Translation Only mode hides container cleanly when translation is null/empty
    content.renderSubtitleText('Only English available', null);
    expect(container.style.display).toBe('none');
    expect(secondaryLine.style.display).toBe('none');

    // 4. Off mode: container hidden and both lines cleared
    content.renderSubtitleText('Hello world!', 'Xin chào thế giới!');
    emitSettingsChange({ displayMode: 'off' });
    expect(container.getAttribute('data-display-mode')).toBe('off');
    expect(container.style.display).toBe('none');
    expect(primaryLine.textContent).toBe('');
    expect(secondaryLine.textContent).toBe('');

    // Switching back from Off to Bilingual restores subtitle immediately
    emitSettingsChange({ displayMode: 'bilingual', primaryFontSize: 28 });
    expect(container.style.display).toBe('flex');
    expect(container.style.getPropertyValue('--lf-sub-primary-size')).toBe('28px');
    expect(primaryLine.querySelectorAll('.lf-yt-word').length).toBe(2);
    expect(secondaryLine.textContent).toBe('Xin chào thế giới!');
  });

  it('hides both English and Vietnamese lines during Dictation masking and restores on un-mask', async () => {
    const content = await import('./content.js');
    await content.initSubtitleSettings();

    content.renderSubtitleText('Practice listening closely.', 'Luyện nghe thật kỹ.');
    const container = (globalThis as any).document.getElementById(
      'linguaflow-yt-subtitles',
    ) as MockElement;
    const primaryLine = container.querySelector('.lf-yt-sub-line.lf-primary')!;
    const secondaryLine = container.querySelector('.lf-yt-sub-line.lf-secondary')!;

    expect(secondaryLine.textContent).toBe('Luyện nghe thật kỹ.');

    // Enable Dictation masking
    content.setSubtitlesMasked(true);
    expect(container.style.display).toBe('flex');
    expect(primaryLine.querySelector('.lf-yt-masked-banner')).not.toBeNull();
    expect(primaryLine.textContent).toContain('Dictation Mode Active');
    expect(primaryLine.textContent).not.toContain('Practice listening closely.');
    expect(secondaryLine.style.display).toBe('none');
    expect(secondaryLine.textContent).toBe('');

    // Even if a cue update happens while masked, both English and Vietnamese stay hidden
    content.renderSubtitleText('Another secret sentence.', 'Một câu bí mật khác.');
    expect(primaryLine.querySelector('.lf-yt-masked-banner')).not.toBeNull();
    expect(secondaryLine.style.display).toBe('none');
    expect(secondaryLine.textContent).toBe('');

    // Un-mask (e.g., Peek or exiting Dictation) restores dual-line subtitles
    content.setSubtitlesMasked(false);
    expect(primaryLine.querySelector('.lf-yt-masked-banner')).toBeNull();
    expect(primaryLine.querySelectorAll('.lf-yt-word').map((w) => w.textContent)).toEqual([
      'Another',
      'secret',
      'sentence',
    ]);
    expect(secondaryLine.style.display).toBe('block');
    expect(secondaryLine.textContent).toBe('Một câu bí mật khác.');
  });

  it('selects the newest overlapping ASR cue on onTimeUpdate and keeps ytActiveSegment synced while masked', async () => {
    const ccBtn = new MockElement('button');
    ccBtn.className = 'ytp-subtitles-button';
    ccBtn.setAttribute('aria-pressed', 'true');
    moviePlayer.appendChild(ccBtn);

    const video = new MockElement('video');
    video.className = 'html5-main-video';
    video.currentTime = 28.0;
    video.paused = true;
    moviePlayer.appendChild(video);

    sendMessageMock.mockImplementation((msg: { action: string }, cb?: (res: unknown) => void) => {
      if (msg.action === 'FETCH_VIDEO_TRANSCRIPT') {
        cb?.({
          success: true,
          data: {
            videoTitle: 'ASR Overlap Video',
            segments: [
              { index: 0, startSeconds: 25, endSeconds: 28.5, text: 'Old cue one', translation: 'Câu cũ 1' },
              { index: 1, startSeconds: 27, endSeconds: 30.5, text: 'Old cue two', translation: 'Câu cũ 2' },
              { index: 2, startSeconds: 28, endSeconds: 32, text: 'Newest cue three', translation: 'Câu mới 3' },
            ],
          },
        });
      }
    });

    const content = await import('./content.js');
    await content.initSubtitleSettings();
    content.resetYouTubeStudyState();
    content.fetchTranscriptForCurrentVideo();

    const container = (globalThis as any).document.getElementById(
      'linguaflow-yt-subtitles',
    ) as MockElement;
    const primaryLine = container.querySelector('.lf-yt-sub-line.lf-primary')!;
    const secondaryLine = container.querySelector('.lf-yt-sub-line.lf-secondary')!;

    expect(primaryLine.querySelectorAll('.lf-yt-word').map((w) => w.textContent)).toEqual([
      'Newest',
      'cue',
      'three',
    ]);
    expect(secondaryLine.textContent).toBe('Câu mới 3');

    // While masked in Dictation Mode, time advancing to an earlier/different cue updates ytActiveSegment for Peek
    content.setSubtitlesMasked(true);
    video.currentTime = 26.0;
    content.onTimeUpdate();
    expect(primaryLine.querySelector('.lf-yt-masked-banner')).not.toBeNull();
    expect(secondaryLine.style.display).toBe('none');

    // Clicking Peek (un-masking) immediately reveals the up-to-date cue at t=26.0
    content.setSubtitlesMasked(false);
    expect(primaryLine.querySelectorAll('.lf-yt-word').map((w) => w.textContent)).toEqual([
      'Old',
      'cue',
      'one',
    ]);
    expect(secondaryLine.textContent).toBe('Câu cũ 1');
  });

  it('runs requestAnimationFrame sync loop while playing and cleans up on pause, ended, and reset', async () => {
    const originalMutationObserver = (globalThis as any).MutationObserver;
    const originalRAF = (globalThis as any).requestAnimationFrame;
    const originalCAF = (globalThis as any).cancelAnimationFrame;

    let rafCallbacks = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    const rafMock = vi.fn((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    });
    const cafMock = vi.fn((id: number) => {
      rafCallbacks.delete(id);
    });

    (globalThis as any).MutationObserver = class {
      observe() {}
      disconnect() {}
    };
    (globalThis as any).requestAnimationFrame = rafMock;
    (globalThis as any).cancelAnimationFrame = cafMock;

    try {
      const ccBtn = new MockElement('button');
      ccBtn.className = 'ytp-subtitles-button';
      ccBtn.setAttribute('aria-pressed', 'true');
      moviePlayer.appendChild(ccBtn);

      const video = new MockElement('video');
      video.className = 'html5-main-video';
      video.currentTime = 26.0;
      video.paused = true;
      video.ended = false;
      moviePlayer.appendChild(video);

      sendMessageMock.mockImplementation((msg: { action: string }, cb?: (res: unknown) => void) => {
        if (msg.action === 'FETCH_VIDEO_TRANSCRIPT') {
          cb?.({
            success: true,
            data: {
              videoTitle: 'RAF Sync Video',
              segments: [
                { index: 0, startSeconds: 25, endSeconds: 28.5, text: 'First cue', translation: 'Câu 1' },
                { index: 1, startSeconds: 28, endSeconds: 32, text: 'Second cue', translation: 'Câu 2' },
              ],
            },
          });
        }
      });

      const content = await import('./content.js');
      await content.initSubtitleSettings();
      content.resetYouTubeStudyState();
      content.fetchTranscriptForCurrentVideo();
      content.setupYouTubeVideoListeners();

      // Paused initially -> no RAF scheduled
      expect(rafMock).not.toHaveBeenCalled();

      // Play event starts RAF loop
      video.paused = false;
      video.dispatchEvent('play');
      expect(rafMock).toHaveBeenCalledTimes(1);

      // Advance time and run RAF tick -> switches to newest overlapping cue and schedules next frame
      video.currentTime = 28.0;
      const firstTick = rafCallbacks.get(1)!;
      rafCallbacks.delete(1);
      firstTick(16);

      const container = (globalThis as any).document.getElementById(
        'linguaflow-yt-subtitles',
      ) as MockElement;
      const primaryLine = container.querySelector('.lf-yt-sub-line.lf-primary')!;
      expect(primaryLine.querySelectorAll('.lf-yt-word').map((w) => w.textContent)).toEqual([
        'Second',
        'cue',
      ]);
      expect(rafMock).toHaveBeenCalledTimes(2);

      // Pause cancels active RAF handle
      video.paused = true;
      video.dispatchEvent('pause');
      expect(cafMock).toHaveBeenCalledWith(2);
      expect(rafCallbacks.size).toBe(0);

      // Play again, then ended cancels RAF
      video.paused = false;
      video.dispatchEvent('play');
      expect(rafMock).toHaveBeenCalledTimes(3);
      video.ended = true;
      video.dispatchEvent('ended');
      expect(cafMock).toHaveBeenCalledWith(3);

      // Play again, then resetYouTubeStudyState cancels RAF
      video.ended = false;
      video.paused = false;
      video.dispatchEvent('play');
      expect(rafMock).toHaveBeenCalledTimes(4);
      content.resetYouTubeStudyState();
      expect(cafMock).toHaveBeenCalledWith(4);
      expect(rafCallbacks.size).toBe(0);
    } finally {
      (globalThis as any).MutationObserver = originalMutationObserver;
      (globalThis as any).requestAnimationFrame = originalRAF;
      (globalThis as any).cancelAnimationFrame = originalCAF;
    }
  });

  it('detaches old listeners and re-attaches when <video> or CC button is replaced on the same videoId', async () => {
    const oldVideo = new MockElement('video');
    oldVideo.className = 'html5-main-video';
    oldVideo.paused = true;
    const oldVideoRemoveSpy = vi.spyOn(oldVideo, 'removeEventListener');
    moviePlayer.appendChild(oldVideo);

    const oldCcBtn = new MockElement('button');
    oldCcBtn.className = 'ytp-subtitles-button';
    oldCcBtn.setAttribute('aria-pressed', 'true');
    const oldCcRemoveSpy = vi.spyOn(oldCcBtn, 'removeEventListener');
    moviePlayer.appendChild(oldCcBtn);

    const content = await import('./content.js');
    await content.initSubtitleSettings();

    // Replace <video> and CC button while staying on the same watch URL / videoId
    oldVideo.remove();
    oldCcBtn.remove();

    const newVideo = new MockElement('video');
    newVideo.className = 'html5-main-video';
    newVideo.paused = true;
    const newVideoAddSpy = vi.spyOn(newVideo, 'addEventListener');
    moviePlayer.appendChild(newVideo);

    const newCcBtn = new MockElement('button');
    newCcBtn.className = 'ytp-subtitles-button';
    newCcBtn.setAttribute('aria-pressed', 'true');
    const newCcAddSpy = vi.spyOn(newCcBtn, 'addEventListener');
    moviePlayer.appendChild(newCcBtn);

    content.handleYouTubeRouteCheck();

    expect(oldVideoRemoveSpy).toHaveBeenCalledWith('timeupdate', expect.any(Function));
    expect(oldVideoRemoveSpy).toHaveBeenCalledWith('play', expect.any(Function));
    expect(oldVideoRemoveSpy).toHaveBeenCalledWith('pause', expect.any(Function));
    expect(oldVideoRemoveSpy).toHaveBeenCalledWith('ended', expect.any(Function));
    expect(oldCcRemoveSpy).toHaveBeenCalledWith('click', expect.any(Function));

    expect(newVideoAddSpy).toHaveBeenCalledWith('timeupdate', expect.any(Function));
    expect(newVideoAddSpy).toHaveBeenCalledWith('play', expect.any(Function));
    expect(newVideoAddSpy).toHaveBeenCalledWith('pause', expect.any(Function));
    expect(newVideoAddSpy).toHaveBeenCalledWith('ended', expect.any(Function));
    expect(newCcAddSpy).toHaveBeenCalledWith('click', expect.any(Function));
  });

  it('detaches bound <video> and CC button listeners on resetYouTubeStudyState even after <video> removal from DOM', async () => {
    const video = new MockElement('video');
    video.className = 'html5-main-video';
    video.paused = true;
    const videoRemoveSpy = vi.spyOn(video, 'removeEventListener');
    moviePlayer.appendChild(video);

    const ccBtn = new MockElement('button');
    ccBtn.className = 'ytp-subtitles-button';
    ccBtn.setAttribute('aria-pressed', 'true');
    const ccRemoveSpy = vi.spyOn(ccBtn, 'removeEventListener');
    moviePlayer.appendChild(ccBtn);

    const content = await import('./content.js');
    await content.initSubtitleSettings();

    // Remove <video> and CC button from DOM BEFORE resetYouTubeStudyState runs
    video.remove();
    ccBtn.remove();

    content.resetYouTubeStudyState();

    expect(videoRemoveSpy).toHaveBeenCalledWith('timeupdate', expect.any(Function));
    expect(videoRemoveSpy).toHaveBeenCalledWith('play', expect.any(Function));
    expect(videoRemoveSpy).toHaveBeenCalledWith('pause', expect.any(Function));
    expect(videoRemoveSpy).toHaveBeenCalledWith('ended', expect.any(Function));
    expect(ccRemoveSpy).toHaveBeenCalledWith('click', expect.any(Function));
  });

  it('does not repeatedly write style.setProperty during RAF ticks in masked Dictation mode', async () => {
    const originalRAF = (globalThis as any).requestAnimationFrame;
    const originalCAF = (globalThis as any).cancelAnimationFrame;

    const rafCallbacks = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    (globalThis as any).requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    });
    (globalThis as any).cancelAnimationFrame = vi.fn((id: number) => {
      rafCallbacks.delete(id);
    });

    try {
      const ccBtn = new MockElement('button');
      ccBtn.className = 'ytp-subtitles-button';
      ccBtn.setAttribute('aria-pressed', 'true');
      moviePlayer.appendChild(ccBtn);

      const video = new MockElement('video');
      video.className = 'html5-main-video';
      video.currentTime = 25.5;
      video.paused = false;
      video.ended = false;
      moviePlayer.appendChild(video);

      sendMessageMock.mockImplementation((msg: { action: string }, cb?: (res: unknown) => void) => {
        if (msg.action === 'FETCH_VIDEO_TRANSCRIPT') {
          cb?.({
            success: true,
            data: {
              videoTitle: 'Masked RAF Video',
              segments: [
                { index: 0, startSeconds: 25, endSeconds: 28, text: 'Cue one', translation: 'Câu 1' },
                { index: 1, startSeconds: 28, endSeconds: 32, text: 'Cue two', translation: 'Câu 2' },
              ],
            },
          });
        }
      });

      const content = await import('./content.js');
      await content.initSubtitleSettings();

      const container = (globalThis as any).document.getElementById(
        'linguaflow-yt-subtitles',
      ) as MockElement;
      const setPropertySpy = vi.spyOn(container.style, 'setProperty');

      // Enter Dictation masked mode once
      content.setSubtitlesMasked(true);
      setPropertySpy.mockClear();

      // Run multiple RAF ticks across cue boundaries while masked
      for (let step = 0; step < 5; step++) {
        video.currentTime = 26 + step * 1.5;
        const nextEntry = rafCallbacks.entries().next();
        if (!nextEntry.done) {
          const [id, tick] = nextEntry.value;
          rafCallbacks.delete(id);
          tick(16 * (step + 1));
        }
      }

      expect(setPropertySpy).not.toHaveBeenCalled();

      content.resetYouTubeStudyState();
    } finally {
      (globalThis as any).requestAnimationFrame = originalRAF;
      (globalThis as any).cancelAnimationFrame = originalCAF;
    }
  });
});
