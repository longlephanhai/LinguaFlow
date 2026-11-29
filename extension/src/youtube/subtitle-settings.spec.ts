import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  DEFAULT_SUBTITLE_SETTINGS,
  SUBTITLE_SETTINGS_STORAGE_KEY,
  sanitizeSubtitleSettings,
  loadSubtitleSettings,
  saveSubtitleSettings,
  resetSubtitleSettings,
  subscribeSubtitleSettings,
  applySubtitleSettingsToContainer,
  type SubtitleSettings,
} from './subtitle-settings.js';

describe('Subtitle Settings Module', () => {
  let originalChrome: unknown;

  beforeEach(() => {
    originalChrome = (globalThis as any).chrome;
  });

  afterEach(() => {
    (globalThis as any).chrome = originalChrome;
    vi.restoreAllMocks();
  });

  describe('sanitizeSubtitleSettings', () => {
    it('returns default settings for null, undefined, primitives, and arrays', () => {
      expect(sanitizeSubtitleSettings(undefined)).toEqual(DEFAULT_SUBTITLE_SETTINGS);
      expect(sanitizeSubtitleSettings(null)).toEqual(DEFAULT_SUBTITLE_SETTINGS);
      expect(sanitizeSubtitleSettings('invalid')).toEqual(DEFAULT_SUBTITLE_SETTINGS);
      expect(sanitizeSubtitleSettings(['bilingual'])).toEqual(DEFAULT_SUBTITLE_SETTINGS);
    });

    it('clamps numeric values to allowed ranges and falls back on non-finite numbers', () => {
      const clampedLow = sanitizeSubtitleSettings({
        primaryFontSize: 4,
        secondaryFontSize: 2,
        bgOpacity: -15,
        bottomOffset: 5,
        maxWidth: 10,
      });
      expect(clampedLow).toEqual({
        ...DEFAULT_SUBTITLE_SETTINGS,
        primaryFontSize: 14,
        secondaryFontSize: 12,
        bgOpacity: 0,
        bottomOffset: 20,
        maxWidth: 40,
      });

      const clampedHigh = sanitizeSubtitleSettings({
        primaryFontSize: 99,
        secondaryFontSize: 60,
        bgOpacity: 150,
        bottomOffset: 400,
        maxWidth: 120,
      });
      expect(clampedHigh).toEqual({
        ...DEFAULT_SUBTITLE_SETTINGS,
        primaryFontSize: 36,
        secondaryFontSize: 28,
        bgOpacity: 100,
        bottomOffset: 160,
        maxWidth: 95,
      });

      const nonFinite = sanitizeSubtitleSettings({
        primaryFontSize: Number.NaN,
        secondaryFontSize: Number.POSITIVE_INFINITY,
        bgOpacity: '85' as unknown as number,
        bottomOffset: null as unknown as number,
        maxWidth: undefined,
      });
      expect(nonFinite).toEqual(DEFAULT_SUBTITLE_SETTINGS);
    });

    it('validates displayMode and rejects unknown values', () => {
      expect(sanitizeSubtitleSettings({ displayMode: 'bilingual' }).displayMode).toBe('bilingual');
      expect(sanitizeSubtitleSettings({ displayMode: 'primary_only' }).displayMode).toBe(
        'primary_only',
      );
      expect(sanitizeSubtitleSettings({ displayMode: 'translation_only' }).displayMode).toBe(
        'translation_only',
      );
      expect(sanitizeSubtitleSettings({ displayMode: 'off' }).displayMode).toBe('off');
      expect(sanitizeSubtitleSettings({ displayMode: 'karaoke' }).displayMode).toBe('bilingual');
    });

    it('validates hex colors safely and rejects CSS injection payloads', () => {
      const valid = sanitizeSubtitleSettings({
        primaryColor: ' #fff ',
        secondaryColor: '#FDE68A',
      });
      expect(valid.primaryColor).toBe('#fff');
      expect(valid.secondaryColor).toBe('#FDE68A');

      const invalid = sanitizeSubtitleSettings({
        primaryColor: '#fff; background: url(https://evil.test)',
        secondaryColor: 'rgb(255, 0, 0)',
      });
      expect(invalid.primaryColor).toBe(DEFAULT_SUBTITLE_SETTINGS.primaryColor);
      expect(invalid.secondaryColor).toBe(DEFAULT_SUBTITLE_SETTINGS.secondaryColor);

      const badLength = sanitizeSubtitleSettings({
        primaryColor: '#12345',
        secondaryColor: 'expression(alert(1))',
      });
      expect(badLength.primaryColor).toBe(DEFAULT_SUBTITLE_SETTINGS.primaryColor);
      expect(badLength.secondaryColor).toBe(DEFAULT_SUBTITLE_SETTINGS.secondaryColor);
    });
  });

  describe('chrome.storage.local persistence', () => {
    it('returns defaults safely when chrome.storage.local is undefined', async () => {
      delete (globalThis as any).chrome;

      await expect(loadSubtitleSettings()).resolves.toEqual(DEFAULT_SUBTITLE_SETTINGS);
      await expect(saveSubtitleSettings({ primaryFontSize: 24 })).resolves.toEqual({
        ...DEFAULT_SUBTITLE_SETTINGS,
        primaryFontSize: 24,
      });
      await expect(resetSubtitleSettings()).resolves.toEqual(DEFAULT_SUBTITLE_SETTINGS);
    });

    it('loads, patches, and resets settings via callback-based chrome.storage.local', async () => {
      const store: Record<string, unknown> = {
        [SUBTITLE_SETTINGS_STORAGE_KEY]: {
          displayMode: 'primary_only',
          primaryFontSize: 26,
          bgOpacity: 999,
        },
      };

      (globalThis as any).chrome = {
        runtime: { lastError: undefined },
        storage: {
          local: {
            get: vi.fn((keys: string[], cb: (res: Record<string, unknown>) => void) => {
              const res: Record<string, unknown> = {};
              for (const k of keys) {
                if (store[k] !== undefined) res[k] = store[k];
              }
              cb(res);
            }),
            set: vi.fn((items: Record<string, unknown>, cb?: () => void) => {
              Object.assign(store, items);
              cb?.();
            }),
          },
        },
      };

      const loaded = await loadSubtitleSettings();
      expect(loaded).toEqual({
        ...DEFAULT_SUBTITLE_SETTINGS,
        displayMode: 'primary_only',
        primaryFontSize: 26,
        bgOpacity: 100,
      });

      const saved = await saveSubtitleSettings({
        displayMode: 'translation_only',
        secondaryColor: '#ffffff',
      });
      expect(saved).toEqual({
        ...DEFAULT_SUBTITLE_SETTINGS,
        displayMode: 'translation_only',
        primaryFontSize: 26,
        bgOpacity: 100,
        secondaryColor: '#ffffff',
      });
      expect(store[SUBTITLE_SETTINGS_STORAGE_KEY]).toEqual(saved);

      const reset = await resetSubtitleSettings();
      expect(reset).toEqual(DEFAULT_SUBTITLE_SETTINGS);
      expect(store[SUBTITLE_SETTINGS_STORAGE_KEY]).toEqual(DEFAULT_SUBTITLE_SETTINGS);
    });

    it('supports promise-based chrome.storage.local mocks', async () => {
      const store: Record<string, unknown> = {};
      (globalThis as any).chrome = {
        storage: {
          local: {
            get: vi.fn(async (keys: string[]) => {
              const res: Record<string, unknown> = {};
              for (const k of keys) {
                if (store[k] !== undefined) res[k] = store[k];
              }
              return res;
            }),
            set: vi.fn(async (items: Record<string, unknown>) => {
              Object.assign(store, items);
            }),
          },
        },
      };

      const saved = await saveSubtitleSettings({ bottomOffset: 100 });
      expect(saved.bottomOffset).toBe(100);
      const loaded = await loadSubtitleSettings();
      expect(loaded.bottomOffset).toBe(100);
    });
  });

  describe('subscribeSubtitleSettings', () => {
    it('returns a safe no-op unsubscribe when chrome.storage.onChanged is unavailable', () => {
      delete (globalThis as any).chrome;
      const unsub = subscribeSubtitleSettings(() => {});
      expect(() => unsub()).not.toThrow();
    });

    it('subscribes to local subtitleSettings changes and unsubscribes cleanly', () => {
      type StorageChangeListener = (
        changes: Record<string, chrome.storage.StorageChange>,
        areaName: string,
      ) => void;
      const addListener = vi.fn<(fn: StorageChangeListener) => void>();
      const removeListener = vi.fn<(fn: StorageChangeListener) => void>();

      (globalThis as any).chrome = {
        storage: {
          onChanged: {
            addListener,
            removeListener,
          },
        },
      };

      const callback = vi.fn();
      const unsub = subscribeSubtitleSettings(callback);
      expect(addListener).toHaveBeenCalledTimes(1);
      const registeredListener = addListener.mock.calls[0][0];

      // Ignore non-local areas and unrelated keys
      registeredListener(
        { [SUBTITLE_SETTINGS_STORAGE_KEY]: { newValue: { displayMode: 'off' } } },
        'sync',
      );
      registeredListener({ accessToken: { newValue: 'abc' } }, 'local');
      expect(callback).not.toHaveBeenCalled();

      // Deliver sanitized local subtitleSettings update
      registeredListener(
        {
          [SUBTITLE_SETTINGS_STORAGE_KEY]: {
            newValue: {
              displayMode: 'translation_only',
              secondaryFontSize: 22,
              primaryColor: 'invalid-color',
            },
          },
        },
        'local',
      );
      expect(callback).toHaveBeenCalledTimes(1);
      expect(callback).toHaveBeenCalledWith({
        ...DEFAULT_SUBTITLE_SETTINGS,
        displayMode: 'translation_only',
        secondaryFontSize: 22,
      });

      unsub();
      expect(removeListener).toHaveBeenCalledTimes(1);
      expect(removeListener).toHaveBeenCalledWith(registeredListener);
    });

    it('returns a safe no-op unsubscribe when chrome.storage.onChanged.addListener throws on invalidated context', () => {
      (globalThis as any).chrome = {
        storage: {
          onChanged: {
            addListener: vi.fn(() => {
              throw new Error('Extension context invalidated.');
            }),
            removeListener: vi.fn(),
          },
        },
      };

      const unsub = subscribeSubtitleSettings(() => {});
      expect(() => unsub()).not.toThrow();
    });
  });

  describe('applySubtitleSettingsToContainer', () => {
    it('sets CSS custom properties and data-display-mode on the container', () => {
      const styleMap: Record<string, string> = {};
      const attrs: Record<string, string> = {};
      const fakeContainer = {
        style: {
          setProperty: vi.fn((name: string, val: string) => {
            styleMap[name] = val;
          }),
        },
        setAttribute: vi.fn((name: string, val: string) => {
          attrs[name] = val;
        }),
      } as unknown as HTMLElement;

      const settings: SubtitleSettings = {
        displayMode: 'primary_only',
        primaryFontSize: 24,
        secondaryFontSize: 16,
        primaryColor: '#ffffff',
        secondaryColor: '#fde68a',
        bgOpacity: 70,
        bottomOffset: 90,
        maxWidth: 75,
      };

      applySubtitleSettingsToContainer(fakeContainer, settings);

      expect(styleMap).toEqual({
        '--lf-sub-primary-size': '24px',
        '--lf-sub-secondary-size': '16px',
        '--lf-sub-primary-color': '#ffffff',
        '--lf-sub-secondary-color': '#fde68a',
        '--lf-sub-bg-alpha': '0.7',
        '--lf-sub-bottom': '90px',
        '--lf-sub-max-width': '75%',
      });
      expect(attrs['data-display-mode']).toBe('primary_only');
    });
  });

  describe('serialized write queue', () => {
    it('serializes concurrent saveSubtitleSettings calls so rapid patches never overwrite each other', async () => {
      const store: Record<string, unknown> = {};
      (globalThis as any).chrome = {
        runtime: { lastError: undefined },
        storage: {
          local: {
            get: vi.fn((keys: string[], cb: (res: Record<string, unknown>) => void) => {
              const snapshot: Record<string, unknown> = {};
              for (const k of keys) {
                if (store[k] !== undefined) {
                  snapshot[k] = structuredClone(store[k]);
                }
              }
              setTimeout(() => cb(snapshot), 10);
            }),
            set: vi.fn((items: Record<string, unknown>, cb?: () => void) => {
              const snapshot = structuredClone(items);
              setTimeout(() => {
                Object.assign(store, snapshot);
                cb?.();
              }, 10);
            }),
          },
        },
      };

      const p1 = saveSubtitleSettings({ primaryFontSize: 28 });
      const p2 = saveSubtitleSettings({ bgOpacity: 40 });
      const p3 = saveSubtitleSettings({ primaryColor: '#38bdf8', displayMode: 'primary_only' });

      const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

      expect(r1.primaryFontSize).toBe(28);
      expect(r2).toEqual({
        ...DEFAULT_SUBTITLE_SETTINGS,
        primaryFontSize: 28,
        bgOpacity: 40,
      });
      expect(r3).toEqual({
        ...DEFAULT_SUBTITLE_SETTINGS,
        primaryFontSize: 28,
        bgOpacity: 40,
        primaryColor: '#38bdf8',
        displayMode: 'primary_only',
      });
      expect(store[SUBTITLE_SETTINGS_STORAGE_KEY]).toEqual(r3);
    });

    it('serializes resetSubtitleSettings behind pending saveSubtitleSettings writes', async () => {
      const store: Record<string, unknown> = {};
      (globalThis as any).chrome = {
        runtime: { lastError: undefined },
        storage: {
          local: {
            get: vi.fn((keys: string[], cb: (res: Record<string, unknown>) => void) => {
              const snapshot: Record<string, unknown> = {};
              for (const k of keys) {
                if (store[k] !== undefined) snapshot[k] = structuredClone(store[k]);
              }
              setTimeout(() => cb(snapshot), 10);
            }),
            set: vi.fn((items: Record<string, unknown>, cb?: () => void) => {
              const snapshot = structuredClone(items);
              setTimeout(() => {
                Object.assign(store, snapshot);
                cb?.();
              }, 10);
            }),
          },
        },
      };

      const savePromise = saveSubtitleSettings({ primaryFontSize: 34, displayMode: 'off' });
      const resetPromise = resetSubtitleSettings();

      await Promise.all([savePromise, resetPromise]);
      expect(store[SUBTITLE_SETTINGS_STORAGE_KEY]).toEqual(DEFAULT_SUBTITLE_SETTINGS);
    });
  });
});
