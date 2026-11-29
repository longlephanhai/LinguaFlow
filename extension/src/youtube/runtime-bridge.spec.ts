import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  EXTENSION_CONTEXT_INVALIDATED_ERROR,
  isExtensionContextValid,
  safeSendRuntimeMessage,
} from './runtime-bridge.js';

describe('runtime-bridge', () => {
  let originalChrome: unknown;

  beforeEach(() => {
    originalChrome = (globalThis as any).chrome;
  });

  afterEach(() => {
    (globalThis as any).chrome = originalChrome;
    vi.restoreAllMocks();
  });

  it('detects invalid context when chrome is undefined or real runtime wrapper lost id', () => {
    delete (globalThis as any).chrome;
    expect(isExtensionContextValid()).toBe(false);

    (globalThis as any).chrome = {
      runtime: {
        id: undefined,
        getManifest: () => ({}),
        sendMessage: vi.fn(),
      },
    };
    expect(isExtensionContextValid()).toBe(false);

    // Valid real Chrome runtime
    (globalThis as any).chrome = {
      runtime: {
        id: 'ext-123',
        getManifest: () => ({}),
        sendMessage: vi.fn(),
      },
    };
    expect(isExtensionContextValid()).toBe(true);

    // Minimal unit test mock without id/getManifest remains valid
    (globalThis as any).chrome = {
      runtime: {
        sendMessage: vi.fn(),
      },
    };
    expect(isExtensionContextValid()).toBe(true);
  });

  it('catches synchronous Extension context invalidated errors in safeSendRuntimeMessage', () => {
    (globalThis as any).chrome = {
      runtime: {
        id: 'ext-123',
        getManifest: () => ({}),
        sendMessage: vi.fn(() => {
          throw new Error('Extension context invalidated.');
        }),
      },
    };

    const cb = vi.fn();
    const ok = safeSendRuntimeMessage({ action: 'LOOKUP_WORD' }, cb);

    expect(ok).toBe(false);
    expect(cb).toHaveBeenCalledWith({
      success: false,
      ok: false,
      error: EXTENSION_CONTEXT_INVALIDATED_ERROR,
    });
  });

  it('short-circuits without calling sendMessage when context is already invalidated', () => {
    const sendMessage = vi.fn();
    (globalThis as any).chrome = {
      runtime: {
        id: undefined,
        getURL: () => 'chrome-extension://invalid/',
        sendMessage,
      },
    };

    const cb = vi.fn();
    const ok = safeSendRuntimeMessage({ action: 'FETCH_VIDEO_TRANSCRIPT' }, cb);

    expect(ok).toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(cb).toHaveBeenCalledWith({
      success: false,
      ok: false,
      error: EXTENSION_CONTEXT_INVALIDATED_ERROR,
    });
  });
});
