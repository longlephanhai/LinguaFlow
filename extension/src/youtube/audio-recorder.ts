export type MicErrorCode =
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'UNSUPPORTED'
  | 'RECORDING_FAILED'
  | 'PLAYBACK_FAILED';

export class MicRecorderError extends Error {
  public readonly code: MicErrorCode;

  constructor(code: MicErrorCode, message: string) {
    super(message);
    this.name = 'MicRecorderError';
    this.code = code;
  }
}

export interface MicRecordingHandle {
  stop: () => Promise<Blob>;
  cancel: () => void;
  mimeType: string;
}

const MAX_RECORDING_DURATION_MS = 20_000;

export function classifyMicError(err: unknown): MicRecorderError {
  if (err instanceof MicRecorderError) {
    return err;
  }

  const errName = (err as { name?: string } | null)?.name || '';
  const errMessage = (err as { message?: string } | null)?.message || '';

  if (
    errName === 'NotAllowedError' ||
    errName === 'PermissionDeniedError' ||
    errName === 'SecurityError' ||
    /permission/i.test(errMessage)
  ) {
    return new MicRecorderError(
      'PERMISSION_DENIED',
      'Microphone permission denied. Please allow microphone access for youtube.com in browser site settings (Cấp quyền Micro để ghi âm).',
    );
  }

  if (
    errName === 'NotFoundError' ||
    errName === 'DevicesNotFoundError' ||
    errName === 'NotReadableError' ||
    errName === 'TrackStartError'
  ) {
    return new MicRecorderError(
      'NOT_FOUND',
      'No working microphone found or microphone is busy in another app (Không tìm thấy micro khả dụng).',
    );
  }

  return new MicRecorderError(
    'RECORDING_FAILED',
    errMessage || 'Unable to start microphone recording.',
  );
}

function resolvePreferredMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'audio/webm';
  }
  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
    return 'audio/webm;codecs=opus';
  }
  if (MediaRecorder.isTypeSupported('audio/webm')) {
    return 'audio/webm';
  }
  return '';
}

function stopStreamTracks(stream: MediaStream): void {
  try {
    stream.getTracks().forEach((track) => track.stop());
  } catch {
    // Ignore track stop errors during cleanup
  }
}

export async function startMicRecording(
  onAutoStop?: (blob: Blob) => void,
): Promise<MicRecordingHandle> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function' ||
    typeof MediaRecorder === 'undefined'
  ) {
    throw new MicRecorderError(
      'UNSUPPORTED',
      'Microphone recording is not supported in this browser environment.',
    );
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    throw classifyMicError(err);
  }

  const preferredMime = resolvePreferredMimeType();
  let mediaRecorder: MediaRecorder;
  try {
    const options: MediaRecorderOptions = { audioBitsPerSecond: 32000 };
    if (preferredMime) {
      options.mimeType = preferredMime;
    }
    mediaRecorder = new MediaRecorder(stream, options);
  } catch {
    try {
      mediaRecorder = new MediaRecorder(stream);
    } catch (err) {
      stopStreamTracks(stream);
      throw classifyMicError(err);
    }
  }

  const actualMimeType = mediaRecorder.mimeType || preferredMime || 'audio/webm';
  const chunks: BlobPart[] = [];
  let isCancelled = false;
  let stopPromise: Promise<Blob> | null = null;
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;

  mediaRecorder.ondataavailable = (event: BlobEvent) => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  const stop = (): Promise<Blob> => {
    if (stopPromise) {
      return stopPromise;
    }

    if (safetyTimer) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }

    stopPromise = new Promise<Blob>((resolve, reject) => {
      if (mediaRecorder.state === 'inactive') {
        stopStreamTracks(stream);
        resolve(new Blob(chunks, { type: actualMimeType }));
        return;
      }

      mediaRecorder.onstop = () => {
        stopStreamTracks(stream);
        if (isCancelled) {
          resolve(new Blob([], { type: actualMimeType }));
          return;
        }
        resolve(new Blob(chunks, { type: actualMimeType }));
      };

      mediaRecorder.onerror = (event: Event) => {
        stopStreamTracks(stream);
        const recErr = (event as { error?: unknown }).error;
        reject(classifyMicError(recErr));
      };

      try {
        mediaRecorder.stop();
      } catch (err) {
        stopStreamTracks(stream);
        reject(classifyMicError(err));
      }
    });

    return stopPromise;
  };

  const cancel = (): void => {
    isCancelled = true;
    if (safetyTimer) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    if (mediaRecorder.state !== 'inactive') {
      try {
        mediaRecorder.stop();
      } catch {
        // Ignore stop error on cancel
      }
    }
    stopStreamTracks(stream);
  };

  safetyTimer = setTimeout(() => {
    safetyTimer = null;
    if (!isCancelled && mediaRecorder.state !== 'inactive') {
      stop()
        .then((blob) => {
          if (!isCancelled) {
            onAutoStop?.(blob);
          }
        })
        .catch(() => {
          // Ignore auto-stop errors
        });
    }
  }, MAX_RECORDING_DURATION_MS);

  mediaRecorder.start();

  return {
    stop,
    cancel,
    mimeType: actualMimeType,
  };
}

let activeAudioContext: AudioContext | null = null;
let activeAudioSource: AudioBufferSourceNode | null = null;
let activePlaybackResolve: (() => void) | null = null;

export function stopPlayback(): void {
  if (activeAudioSource) {
    try {
      activeAudioSource.onended = null;
      activeAudioSource.stop();
      activeAudioSource.disconnect();
    } catch {
      // Ignore already-stopped source errors
    }
    activeAudioSource = null;
  }

  if (activePlaybackResolve) {
    const resolve = activePlaybackResolve;
    activePlaybackResolve = null;
    resolve();
  }
}

export async function playRecordedBlob(blob: Blob): Promise<void> {
  if (!blob || blob.size === 0) {
    throw new MicRecorderError('PLAYBACK_FAILED', 'No recorded audio available to play.');
  }

  stopPlayback();

  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    throw new MicRecorderError(
      'PLAYBACK_FAILED',
      'Web Audio API is not available in this browser.',
    );
  }

  if (!activeAudioContext || activeAudioContext.state === 'closed') {
    activeAudioContext = new AudioCtx();
  }

  if (activeAudioContext.state === 'suspended') {
    await activeAudioContext.resume();
  }

  const arrayBuffer = await blob.arrayBuffer();
  const audioBuffer = await activeAudioContext.decodeAudioData(arrayBuffer);

  return new Promise<void>((resolve) => {
    if (!activeAudioContext) {
      resolve();
      return;
    }
    const source = activeAudioContext.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(activeAudioContext.destination);

    activeAudioSource = source;
    activePlaybackResolve = resolve;

    source.onended = () => {
      if (activeAudioSource === source) {
        activeAudioSource = null;
      }
      if (activePlaybackResolve === resolve) {
        activePlaybackResolve = null;
      }
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      resolve();
    };

    source.start(0);
  });
}

