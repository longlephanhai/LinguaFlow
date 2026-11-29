export const EXTENSION_CONTEXT_INVALIDATED_ERROR = 'EXTENSION_CONTEXT_INVALIDATED';
export const EXTENSION_CONTEXT_INVALIDATED_MESSAGE =
  'Extension was updated. Refresh this page (F5) to continue.';

/**
 * Checks whether the Chrome extension runtime context is still active.
 * Minimal test mocks that omit chrome.runtime.id and manifest/URL helpers are treated as valid
 * so existing unit tests without full Chrome metadata continue to work.
 */
export function isExtensionContextValid(): boolean {
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime) {
      return false;
    }
    if (('getManifest' in chrome.runtime || 'getURL' in chrome.runtime) && !chrome.runtime.id) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Safely sends a runtime message to the background worker without throwing
 * when the extension has been reloaded/invalidated on an open tab.
 */
export function safeSendRuntimeMessage<T = any>(
  message: unknown,
  callback?: (res: T | undefined) => void,
): boolean {
  const notifyInvalidated = () => {
    callback?.({
      success: false,
      ok: false,
      error: EXTENSION_CONTEXT_INVALIDATED_ERROR,
    } as unknown as T);
  };

  let sendMessage: ((msg: unknown, cb?: (res: unknown) => void) => unknown) | undefined;
  try {
    if (!isExtensionContextValid()) {
      notifyInvalidated();
      return false;
    }
    sendMessage = chrome?.runtime?.sendMessage;
    if (typeof sendMessage !== 'function') {
      notifyInvalidated();
      return false;
    }
  } catch {
    notifyInvalidated();
    return false;
  }

  try {
    let callbackInvoked = false;
    const maybePromise = sendMessage.call(chrome.runtime, message, (res: unknown) => {
      callbackInvoked = true;
      try {
        void chrome.runtime?.lastError;
      } catch {
        // Ignore context invalidation when accessing lastError
      }
      callback?.(res as T);
    });
    if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
      (maybePromise as Promise<unknown>).catch(() => {
        if (!callbackInvoked) {
          callbackInvoked = true;
          notifyInvalidated();
        }
      });
    }
    return true;
  } catch {
    notifyInvalidated();
    return false;
  }
}
