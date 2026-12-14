import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface.js';

export interface ParsedCorsOrigins {
  exactOrigins: Set<string>;
  allowChromeExtensions: boolean;
}

const CHROME_EXTENSION_PREFIX = 'chrome-extension://';
const CHROME_EXTENSION_WILDCARD = 'chrome-extension://*';

/**
 * Parses a comma-separated CORS_ORIGIN string into exact origins and
 * a wildcard flag for Chrome extension origins (`chrome-extension://*`).
 * Returns null when unset or empty so callers can fall back to permissive dev CORS.
 */
export function parseCorsOrigins(rawCorsOrigin?: string): ParsedCorsOrigins | null {
  if (!rawCorsOrigin || !rawCorsOrigin.trim()) {
    return null;
  }

  const entries = rawCorsOrigin
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  if (entries.length === 0) {
    return null;
  }

  const exactOrigins = new Set<string>();
  let allowChromeExtensions = false;

  for (const entry of entries) {
    if (entry === CHROME_EXTENSION_WILDCARD || entry === CHROME_EXTENSION_PREFIX) {
      allowChromeExtensions = true;
    } else {
      exactOrigins.add(entry.replace(/\/+$/, ''));
    }
  }

  return { exactOrigins, allowChromeExtensions };
}

/**
 * Checks whether an incoming request Origin header matches the parsed allowlist.
 * Requests without an Origin header (curl, healthchecks, server-to-server) are allowed.
 */
export function isOriginAllowed(
  requestOrigin: string | undefined,
  parsed: ParsedCorsOrigins,
): boolean {
  if (!requestOrigin) {
    return true;
  }

  const normalized = requestOrigin.replace(/\/+$/, '');
  if (parsed.exactOrigins.has(normalized)) {
    return true;
  }

  if (
    parsed.allowChromeExtensions &&
    normalized.startsWith(CHROME_EXTENSION_PREFIX) &&
    normalized.length > CHROME_EXTENSION_PREFIX.length
  ) {
    return true;
  }

  return false;
}

/**
 * Builds NestJS CorsOptions when CORS_ORIGIN is configured, or null if unset/empty.
 */
export function buildCorsOptions(rawCorsOrigin?: string): CorsOptions | null {
  const parsed = parseCorsOrigins(rawCorsOrigin);
  if (!parsed) {
    return null;
  }

  return {
    origin: (requestOrigin, callback) => {
      callback(null, isOriginAllowed(requestOrigin, parsed));
    },
    credentials: true,
  };
}
