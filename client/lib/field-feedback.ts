import { randomUuid } from './random-id.js';

/**
 * Frontline shop-floor / warehouse / weighbridge sensory feedback & offline queue helpers:
 * - Synthesizes crisp Web Audio API tones (no external audio assets required)
 * - Triggers haptic vibration on supported PDA / mobile devices
 * - Persists offline submissions in localStorage when weak/dropped Wi-Fi occurs
 */

function playTone(
  frequency: number,
  durationMs: number,
  type: OscillatorType = 'sine',
  startOffsetSec = 0,
): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, ctx.currentTime + startOffsetSec);
    gain.gain.setValueAtTime(0.14, ctx.currentTime + startOffsetSec);
    gain.gain.exponentialRampToValueAtTime(
      0.001,
      ctx.currentTime + startOffsetSec + durationMs / 1000,
    );
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + startOffsetSec);
    osc.stop(ctx.currentTime + startOffsetSec + durationMs / 1000);
    window.setTimeout(
      () => {
        void ctx.close().catch(() => undefined);
      },
      durationMs + startOffsetSec * 1000 + 80,
    );
  } catch {
    // Ignore autoplay-blocked or unsupported environments
  }
}

export function playSuccessFeedback(): void {
  playTone(880, 90, 'sine', 0);
  playTone(1320, 120, 'sine', 0.09);
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.vibrate === 'function'
  ) {
    try {
      navigator.vibrate(40);
    } catch {
      // Ignore unsupported vibrate
    }
  }
}

export function playErrorFeedback(): void {
  playTone(260, 140, 'sawtooth', 0);
  playTone(200, 180, 'sawtooth', 0.16);
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.vibrate === 'function'
  ) {
    try {
      navigator.vibrate([100, 60, 140]);
    } catch {
      // Ignore unsupported vibrate
    }
  }
}

export interface OfflineQueuedEntry<T> {
  id: string;
  queuedAt: string;
  payload: T;
  label: string;
}

const OFFLINE_PREFIX = 'qinwang:erp:offline-queue:';

export function readOfflineQueue<T>(
  queueName: string,
): OfflineQueuedEntry<T>[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${OFFLINE_PREFIX}${queueName}`);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueuedEntry<T>[]) : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineItem<T>(
  queueName: string,
  payload: T,
  label: string,
): OfflineQueuedEntry<T>[] {
  const next: OfflineQueuedEntry<T>[] = [
    ...readOfflineQueue<T>(queueName),
    {
      id: randomUuid(),
      queuedAt: new Date().toISOString(),
      payload,
      label,
    },
  ];
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        `${OFFLINE_PREFIX}${queueName}`,
        JSON.stringify(next),
      );
    } catch {
      // Ignore quota errors
    }
  }
  return next;
}

export function removeOfflineItem<T>(
  queueName: string,
  id: string,
): OfflineQueuedEntry<T>[] {
  const next = readOfflineQueue<T>(queueName).filter((item) => item.id !== id);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        `${OFFLINE_PREFIX}${queueName}`,
        JSON.stringify(next),
      );
    } catch {
      // Ignore quota errors
    }
  }
  return next;
}
