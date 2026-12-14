import { describe, it, expect, vi } from 'vitest';
import {
  buildCorsOptions,
  isOriginAllowed,
  parseCorsOrigins,
} from './cors.js';

describe('CORS configuration helpers', () => {
  describe('parseCorsOrigins', () => {
    it('returns null when CORS_ORIGIN is undefined or empty', () => {
      expect(parseCorsOrigins(undefined)).toBeNull();
      expect(parseCorsOrigins('')).toBeNull();
      expect(parseCorsOrigins('   ,  , ')).toBeNull();
    });

    it('parses comma-separated origins and strips trailing slashes', () => {
      const parsed = parseCorsOrigins(
        ' https://app.linguaflow.dev/ , http://localhost:5173 ',
      );
      expect(parsed).not.toBeNull();
      expect(parsed?.exactOrigins).toEqual(
        new Set(['https://app.linguaflow.dev', 'http://localhost:5173']),
      );
      expect(parsed?.allowChromeExtensions).toBe(false);
    });

    it('enables Chrome extension wildcard when chrome-extension://* is listed', () => {
      const parsed = parseCorsOrigins(
        'https://app.linguaflow.dev,chrome-extension://*',
      );
      expect(parsed?.exactOrigins).toEqual(new Set(['https://app.linguaflow.dev']));
      expect(parsed?.allowChromeExtensions).toBe(true);
    });
  });

  describe('isOriginAllowed', () => {
    it('allows requests without an Origin header (curl, healthchecks)', () => {
      const parsed = parseCorsOrigins('https://app.linguaflow.dev')!;
      expect(isOriginAllowed(undefined, parsed)).toBe(true);
      expect(isOriginAllowed('', parsed)).toBe(true);
    });

    it('allows listed exact origins and rejects unlisted origins', () => {
      const parsed = parseCorsOrigins(
        'https://app.linguaflow.dev,http://localhost:5173',
      )!;
      expect(isOriginAllowed('https://app.linguaflow.dev', parsed)).toBe(true);
      expect(isOriginAllowed('http://localhost:5173', parsed)).toBe(true);
      expect(isOriginAllowed('https://evil.example.com', parsed)).toBe(false);
    });

    it('allows chrome-extension:// origins only when wildcard is enabled or exact ID matches', () => {
      const withWildcard = parseCorsOrigins(
        'https://app.linguaflow.dev,chrome-extension://*',
      )!;
      expect(
        isOriginAllowed('chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef', withWildcard),
      ).toBe(true);
      expect(isOriginAllowed('chrome-extension://', withWildcard)).toBe(false);

      const exactOnly = parseCorsOrigins(
        'https://app.linguaflow.dev,chrome-extension://specificextensionid',
      )!;
      expect(
        isOriginAllowed('chrome-extension://specificextensionid', exactOnly),
      ).toBe(true);
      expect(
        isOriginAllowed('chrome-extension://otherextensionid', exactOnly),
      ).toBe(false);
    });
  });

  describe('buildCorsOptions', () => {
    it('returns null when CORS_ORIGIN is unset', () => {
      expect(buildCorsOptions(undefined)).toBeNull();
    });

    it('returns CorsOptions with credentials: true and custom origin callback', () => {
      const options = buildCorsOptions('https://app.linguaflow.dev,chrome-extension://*');
      expect(options).not.toBeNull();
      expect(options?.credentials).toBe(true);
      expect(typeof options?.origin).toBe('function');

      const cb = vi.fn();
      const originFn = options?.origin as (
        origin: string | undefined,
        callback: (err: Error | null, allow?: boolean) => void,
      ) => void;

      originFn('https://app.linguaflow.dev', cb);
      expect(cb).toHaveBeenLastCalledWith(null, true);

      originFn('chrome-extension://myext123', cb);
      expect(cb).toHaveBeenLastCalledWith(null, true);

      originFn(undefined, cb);
      expect(cb).toHaveBeenLastCalledWith(null, true);

      originFn('https://unauthorized.example.com', cb);
      expect(cb).toHaveBeenLastCalledWith(null, false);
    });
  });
});
