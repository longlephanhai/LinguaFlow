export type SubtitleDisplayMode = 'bilingual' | 'primary_only' | 'translation_only' | 'off';

export interface SubtitleSettings {
  displayMode: SubtitleDisplayMode;
  primaryFontSize: number;
  secondaryFontSize: number;
  primaryColor: string;
  secondaryColor: string;
  bgOpacity: number;
  bottomOffset: number;
  maxWidth: number;
}

export const SUBTITLE_SETTINGS_STORAGE_KEY = 'subtitleSettings';

export const DEFAULT_SUBTITLE_SETTINGS: SubtitleSettings = {
  displayMode: 'bilingual',
  primaryFontSize: 20,
  secondaryFontSize: 15,
  primaryColor: '#f8fafc',
  secondaryColor: '#fde68a',
  bgOpacity: 85,
  bottomOffset: 60,
  maxWidth: 82,
};

const VALID_DISPLAY_MODES: ReadonlySet<SubtitleDisplayMode> = new Set([
  'bilingual',
  'primary_only',
  'translation_only',
  'off',
]);

const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

function sanitizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') {
    return fallback;
  }
  const trimmed = value.trim();
  return HEX_COLOR_PATTERN.test(trimmed) ? trimmed : fallback;
}

function sanitizeDisplayMode(value: unknown): SubtitleDisplayMode {
  if (typeof value === 'string' && VALID_DISPLAY_MODES.has(value as SubtitleDisplayMode)) {
    return value as SubtitleDisplayMode;
  }
  return DEFAULT_SUBTITLE_SETTINGS.displayMode;
}

/**
 * Normalizes untrusted/partial subtitle settings into safe clamped values.
 */
export function sanitizeSubtitleSettings(raw: unknown): SubtitleSettings {
  const input =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  return {
    displayMode: sanitizeDisplayMode(input.displayMode),
    primaryFontSize: clampInteger(
      input.primaryFontSize,
      DEFAULT_SUBTITLE_SETTINGS.primaryFontSize,
      14,
      36,
    ),
    secondaryFontSize: clampInteger(
      input.secondaryFontSize,
      DEFAULT_SUBTITLE_SETTINGS.secondaryFontSize,
      12,
      28,
    ),
    primaryColor: sanitizeHexColor(input.primaryColor, DEFAULT_SUBTITLE_SETTINGS.primaryColor),
    secondaryColor: sanitizeHexColor(
      input.secondaryColor,
      DEFAULT_SUBTITLE_SETTINGS.secondaryColor,
    ),
    bgOpacity: clampInteger(input.bgOpacity, DEFAULT_SUBTITLE_SETTINGS.bgOpacity, 0, 100),
    bottomOffset: clampInteger(input.bottomOffset, DEFAULT_SUBTITLE_SETTINGS.bottomOffset, 20, 160),
    maxWidth: clampInteger(input.maxWidth, DEFAULT_SUBTITLE_SETTINGS.maxWidth, 40, 95),
  };
}

/**
 * Loads subtitle settings from chrome.storage.local with safe defaults when unavailable.
 */
export function loadSubtitleSettings(): Promise<SubtitleSettings> {
  const storageLocal = typeof chrome !== 'undefined' ? chrome?.storage?.local : undefined;
  if (!storageLocal || typeof storageLocal.get !== 'function') {
    return Promise.resolve({ ...DEFAULT_SUBTITLE_SETTINGS });
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (items?: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      resolve(sanitizeSubtitleSettings(items?.[SUBTITLE_SETTINGS_STORAGE_KEY]));
    };

    try {
      const maybePromise = storageLocal.get([SUBTITLE_SETTINGS_STORAGE_KEY], (res) => {
        void chrome?.runtime?.lastError;
        finish(res);
      }) as unknown;

      if (
        maybePromise &&
        typeof (maybePromise as Promise<Record<string, unknown>>).then === 'function'
      ) {
        (maybePromise as Promise<Record<string, unknown>>).then(finish, () => finish(undefined));
      }
    } catch {
      finish(undefined);
    }
  });
}

function writeSubtitleSettings(settings: SubtitleSettings): Promise<SubtitleSettings> {
  const storageLocal = typeof chrome !== 'undefined' ? chrome?.storage?.local : undefined;
  if (!storageLocal || typeof storageLocal.set !== 'function') {
    return Promise.resolve(settings);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve(settings);
    };

    try {
      const maybePromise = storageLocal.set(
        { [SUBTITLE_SETTINGS_STORAGE_KEY]: settings },
        () => {
          void chrome?.runtime?.lastError;
          finish();
        },
      ) as unknown;

      if (maybePromise && typeof (maybePromise as Promise<void>).then === 'function') {
        (maybePromise as Promise<void>).then(finish, finish);
      }
    } catch {
      finish();
    }
  });
}

let writeQueue: Promise<unknown> = Promise.resolve();

function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => {});
  return next;
}

/**
 * Merges a partial settings patch into stored subtitle settings and persists them.
 * Serialized through writeQueue to prevent read-modify-write races during rapid slider drags.
 */
export function saveSubtitleSettings(
  patch: Partial<SubtitleSettings>,
): Promise<SubtitleSettings> {
  return enqueueWrite(async () => {
    const current = await loadSubtitleSettings();
    const merged = sanitizeSubtitleSettings({ ...current, ...patch });
    return writeSubtitleSettings(merged);
  });
}

/**
 * Resets subtitle settings to defaults and persists them in chrome.storage.local.
 * Serialized through writeQueue so earlier queued writes cannot overwrite a reset.
 */
export function resetSubtitleSettings(): Promise<SubtitleSettings> {
  return enqueueWrite(() => writeSubtitleSettings({ ...DEFAULT_SUBTITLE_SETTINGS }));
}

/**
 * Subscribes to chrome.storage.onChanged updates for subtitle settings.
 */
export function subscribeSubtitleSettings(
  cb: (settings: SubtitleSettings) => void,
): () => void {
  let onChanged: chrome.storage.StorageChangedEvent | undefined;
  try {
    onChanged = typeof chrome !== 'undefined' ? chrome?.storage?.onChanged : undefined;
  } catch {
    return () => {};
  }
  if (!onChanged || typeof onChanged.addListener !== 'function') {
    return () => {};
  }

  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => {
    if (areaName !== 'local') return;
    if (!changes || !(SUBTITLE_SETTINGS_STORAGE_KEY in changes)) return;
    cb(sanitizeSubtitleSettings(changes[SUBTITLE_SETTINGS_STORAGE_KEY]?.newValue));
  };

  try {
    onChanged.addListener(listener);
  } catch {
    return () => {};
  }
  return () => {
    try {
      if (typeof onChanged.removeListener === 'function') {
        onChanged.removeListener(listener);
      }
    } catch {
      // Ignore cleanup errors when extension context is invalidated
    }
  };
}

/**
 * Applies CSS custom properties and display mode attribute onto the subtitle overlay container.
 */
export function applySubtitleSettingsToContainer(
  container: HTMLElement,
  settings: SubtitleSettings,
): void {
  const safe = sanitizeSubtitleSettings(settings);
  const alpha = Number((safe.bgOpacity / 100).toFixed(2)).toString();

  if (container.style && typeof container.style.setProperty === 'function') {
    container.style.setProperty('--lf-sub-primary-size', `${safe.primaryFontSize}px`);
    container.style.setProperty('--lf-sub-secondary-size', `${safe.secondaryFontSize}px`);
    container.style.setProperty('--lf-sub-primary-color', safe.primaryColor);
    container.style.setProperty('--lf-sub-secondary-color', safe.secondaryColor);
    container.style.setProperty('--lf-sub-bg-alpha', alpha);
    container.style.setProperty('--lf-sub-bottom', `${safe.bottomOffset}px`);
    container.style.setProperty('--lf-sub-max-width', `${safe.maxWidth}%`);
  }

  if (typeof container.setAttribute === 'function') {
    container.setAttribute('data-display-mode', safe.displayMode);
  }
}
