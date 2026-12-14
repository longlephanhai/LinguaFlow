import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { injectApiHostPermission } from '../vite.config.js';

describe('Extension Production Build Config', () => {
  it('leaves host_permissions unchanged when VITE_API_URL is unset or blank', () => {
    const baseManifest = {
      manifest_version: 3,
      host_permissions: ['http://localhost:3000/*'],
    };

    expect(injectApiHostPermission(baseManifest, undefined)).toEqual(baseManifest);
    expect(injectApiHostPermission(baseManifest, '   ')).toEqual(baseManifest);
  });

  it('appends <VITE_API_URL origin>/* to host_permissions and deduplicates entries', () => {
    const baseManifest = {
      manifest_version: 3,
      host_permissions: ['http://localhost:3000/*'],
    };

    const withProd = injectApiHostPermission(
      baseManifest,
      'https://linguaflow-api.onrender.com/api/v1/',
    );
    expect(withProd.host_permissions).toEqual([
      'http://localhost:3000/*',
      'https://linguaflow-api.onrender.com/*',
    ]);

    const deduplicated = injectApiHostPermission(withProd, 'https://linguaflow-api.onrender.com');
    expect(deduplicated.host_permissions).toEqual([
      'http://localhost:3000/*',
      'https://linguaflow-api.onrender.com/*',
    ]);
  });

  it('deduplicates localhost when VITE_API_URL points to http://localhost:3000', () => {
    const baseManifest = {
      manifest_version: 3,
      host_permissions: ['http://localhost:3000/*'],
    };

    const result = injectApiHostPermission(baseManifest, 'http://localhost:3000/');
    expect(result.host_permissions).toEqual(['http://localhost:3000/*']);
  });
});

describe('Extension Popup Web App URL', () => {
  let originalDocument: unknown;
  let originalChrome: unknown;
  let clickHandlers: Record<string, () => void>;
  let domReadyHandler: (() => void) | undefined;
  let tabsCreateMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();

    originalDocument = (globalThis as any).document;
    originalChrome = (globalThis as any).chrome;
    clickHandlers = {};
    domReadyHandler = undefined;
    tabsCreateMock = vi.fn();

    (globalThis as any).document = {
      addEventListener: vi.fn((event: string, cb: () => void) => {
        if (event === 'DOMContentLoaded') {
          domReadyHandler = cb;
        }
      }),
      getElementById: vi.fn((id: string) => ({
        classList: { add: vi.fn(), remove: vi.fn() },
        addEventListener: vi.fn((event: string, cb: () => void) => {
          if (event === 'click') {
            clickHandlers[id] = cb;
          }
        }),
      })),
    };

    (globalThis as any).chrome = {
      runtime: {
        sendMessage: vi.fn(),
      },
      tabs: {
        create: tabsCreateMock,
      },
    };
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    (globalThis as any).document = originalDocument;
    (globalThis as any).chrome = originalChrome;
  });

  it('opens default localhost vocabulary URL when VITE_WEB_APP_URL is unset', async () => {
    await import('./popup.js');
    domReadyHandler?.();
    clickHandlers['open-app-btn']?.();

    expect(tabsCreateMock).toHaveBeenCalledWith({
      url: 'http://localhost:5173/vocabulary',
    });
  });

  it('opens configured VITE_WEB_APP_URL vocabulary route without double slashes', async () => {
    vi.stubEnv('VITE_WEB_APP_URL', 'https://linguaflow.vercel.app///');

    await import('./popup.js');
    domReadyHandler?.();
    clickHandlers['open-app-btn']?.();

    expect(tabsCreateMock).toHaveBeenCalledWith({
      url: 'https://linguaflow.vercel.app/vocabulary',
    });
  });
});
