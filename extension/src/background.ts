const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '');

interface StorageData {
  accessToken?: string;
  refreshToken?: string;
  user?: {
    id: string;
    email: string;
    displayName: string;
  };
}

async function getStoredTokens(): Promise<StorageData> {
  return new Promise((resolve) => {
    chrome.storage.local.get(['accessToken', 'refreshToken', 'user'], (res) => {
      resolve(res);
    });
  });
}

async function refreshAccessToken(
  refreshToken: string,
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      ...(signal ? { signal } : {}),
    });

    if (!res.ok) return null;
    const body = await res.json();
    const token = body.data?.accessToken || body.accessToken;
    if (token) {
      await chrome.storage.local.set({ accessToken: token });
      return token;
    }
    return null;
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }
    return null;
  }
}

async function authenticatedFetch(endpoint: string, options: RequestInit = {}): Promise<Response> {
  let { accessToken, refreshToken } = await getStoredTokens();

  if (!accessToken) {
    throw new Error('UNAUTHORIZED');
  }

  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${accessToken}`);
  headers.set('Content-Type', 'application/json');

  let res = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });

  if (res.status === 401 && refreshToken) {
    const newToken = await refreshAccessToken(refreshToken, options.signal ?? undefined);
    if (newToken) {
      headers.set('Authorization', `Bearer ${newToken}`);
      res = await fetch(`${API_BASE_URL}${endpoint}`, {
        ...options,
        headers,
      });
    }
  }

  return res;
}

async function handleAuthenticatedJsonPost(
  endpoint: string,
  payload: unknown,
  fallbackError: string,
): Promise<{ ok: true; data: unknown } | { ok: false; error: string; code: string }> {
  try {
    const res = await authenticatedFetch(endpoint, {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    let body: any = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }

    if (res.status === 401 || body?.error?.code === 'UNAUTHORIZED') {
      return {
        ok: false,
        error: 'Log in via LinguaFlow extension popup to continue.',
        code: 'UNAUTHORIZED',
      };
    }

    if (res.ok && body?.success && body?.data !== undefined) {
      return { ok: true, data: body.data };
    }

    return {
      ok: false,
      error: body?.error?.message || body?.message || fallbackError,
      code: body?.error?.code || (res.ok ? 'API_ERROR' : `HTTP_${res.status}`),
    };
  } catch (err: any) {
    if (err?.message === 'UNAUTHORIZED') {
      return {
        ok: false,
        error: 'Log in via LinguaFlow extension popup to continue.',
        code: 'UNAUTHORIZED',
      };
    }
    return {
      ok: false,
      error: err?.message || fallbackError,
      code: 'NETWORK_ERROR',
    };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const { action, payload } = message;

  if (action === 'GET_AUTH_STATUS') {
    getStoredTokens().then((data) => {
      sendResponse({
        isAuthenticated: !!data.accessToken,
        user: data.user || null,
      });
    });
    return true;
  }

  if (action === 'LOGIN') {
    fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then((res) => res.json())
      .then(async (body) => {
        if (body.success && body.data) {
          await chrome.storage.local.set({
            accessToken: body.data.accessToken,
            refreshToken: body.data.refreshToken,
            user: body.data.user,
          });
          sendResponse({ success: true, user: body.data.user });
        } else {
          sendResponse({
            success: false,
            error: body.error?.message || 'Login failed',
          });
        }
      })
      .catch((err) => {
        sendResponse({ success: false, error: err.message });
      });
    return true;
  }

  if (action === 'LOGOUT') {
    getStoredTokens().then(async ({ accessToken }) => {
      if (accessToken) {
        fetch(`${API_BASE_URL}/auth/logout`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
        }).catch(() => {});
      }
      await chrome.storage.local.remove(['accessToken', 'refreshToken', 'user']);
      sendResponse({ success: true });
    });
    return true;
  }

  if (action === 'LOOKUP_WORD') {
    authenticatedFetch('/vocabulary/lookup', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
      .then((res) => res.json())
      .then((body) => {
        if (body.success && body.data) {
          sendResponse({ success: true, data: body.data });
        } else {
          sendResponse({
            success: false,
            error: body.error?.message || 'Lookup failed',
          });
        }
      })
      .catch((err) => {
        sendResponse({
          success: false,
          error: err.message === 'UNAUTHORIZED' ? 'UNAUTHORIZED' : err.message,
        });
      });
    return true;
  }

  if (action === 'SAVE_OCCURRENCE') {
    authenticatedFetch('/vocabulary/occurrences', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
      .then((res) => res.json())
      .then((body) => {
        if (body.success) {
          sendResponse({ success: true, data: body.data });
        } else {
          sendResponse({
            success: false,
            error: body.error?.message || 'Save failed',
          });
        }
      })
      .catch((err) => {
        sendResponse({
          success: false,
          error: err.message === 'UNAUTHORIZED' ? 'UNAUTHORIZED' : err.message,
        });
      });
    return true;
  }

  if (action === 'FETCH_VIDEO_TRANSCRIPT') {
    const fetchOptions: RequestInit = {
      method: 'POST',
      body: JSON.stringify(payload),
    };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      fetchOptions.signal = AbortSignal.timeout(20000);
    }

    authenticatedFetch('/video/transcript', fetchOptions)
      .then(async (res) => {
        let body: any = null;
        try {
          body = await res.json();
        } catch {
          if (fetchOptions.signal?.aborted) {
            throw fetchOptions.signal.reason || new DOMException('Aborted', 'AbortError');
          }
          body = null;
        }
        if (res.status === 401 || body?.error?.code === 'UNAUTHORIZED') {
          sendResponse({
            success: false,
            error: 'UNAUTHORIZED',
            code: 'UNAUTHORIZED',
          });
          return;
        }
        if (body && body.success && body.data) {
          sendResponse({ success: true, data: body.data });
        } else {
          sendResponse({
            success: false,
            error: body?.error?.message || 'Failed to fetch transcript',
            code: body?.error?.code || 'TRANSCRIPT_ERROR',
          });
        }
      })
      .catch((err) => {
        const isUnauthorized = err?.message === 'UNAUTHORIZED';
        const isTimeout =
          Boolean(fetchOptions.signal?.aborted) ||
          err?.name === 'TimeoutError' ||
          err?.name === 'AbortError';
        sendResponse({
          success: false,
          error: isUnauthorized
            ? 'UNAUTHORIZED'
            : isTimeout
              ? 'Transcript request timed out'
              : err?.message || 'Transcript request failed',
          code: isUnauthorized ? 'UNAUTHORIZED' : 'NETWORK_ERROR',
        });
      });
    return true;
  }

  if (action === 'RECORD_DICTATION_SESSION') {
    handleAuthenticatedJsonPost(
      '/dictation/sessions',
      {
        videoId: payload?.videoId,
        completedSegments: payload?.completedSegments,
        totalSegments: payload?.totalSegments,
        accuracyScore: payload?.accuracyScore,
        timeSpentSeconds: payload?.timeSpentSeconds,
        mistakesCount: payload?.mistakesCount,
      },
      'Failed to save dictation session',
    ).then((result) => sendResponse(result));
    return true;
  }

  if (action === 'SHADOWING_EVALUATE') {
    handleAuthenticatedJsonPost(
      '/shadowing/evaluate',
      {
        targetText: payload?.targetText,
        userAudioBase64: payload?.userAudioBase64,
        userTranscript: payload?.userTranscript,
        videoId: payload?.videoId,
        ...(typeof payload?.segmentIndex === 'number'
          ? { segmentIndex: payload.segmentIndex }
          : {}),
      },
      'Failed to evaluate shadowing speech',
    ).then((result) => sendResponse(result));
    return true;
  }

  return false;
});
