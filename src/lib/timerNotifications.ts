import { getStoredPreference, setStoredPreference } from './api';

const BG_ALERTS_KEY = 'bg_timer_alerts';

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isNotificationSupported()) return 'unsupported';
  return window.Notification.permission;
}

export function isBackgroundAlertsEnabled(): boolean {
  return getStoredPreference(BG_ALERTS_KEY, '1') !== '0';
}

export function setBackgroundAlertsEnabled(enabled: boolean): void {
  setStoredPreference(BG_ALERTS_KEY, enabled ? '1' : '0');
}

export async function requestTimerNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (!isNotificationSupported()) return 'unsupported';
  if (window.Notification.permission !== 'default') {
    return window.Notification.permission;
  }
  try {
    return await window.Notification.requestPermission();
  } catch {
    return window.Notification.permission;
  }
}

export async function showTimerNotification(opts: {
  title: string;
  body: string;
  tag?: string;
  silent?: boolean;
}): Promise<boolean> {
  if (!isNotificationSupported()) return false;
  if (window.Notification.permission !== 'granted') return false;
  if (!isBackgroundAlertsEnabled()) return false;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(opts.title, {
          body: opts.body,
          tag: opts.tag || 'prepzo-timer',
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          silent: Boolean(opts.silent),
          renotify: !opts.silent,
        } as NotificationOptions);
        return true;
      }
    }
    const n = new window.Notification(opts.title, {
      body: opts.body,
      tag: opts.tag || 'prepzo-timer',
      icon: '/pwa-192x192.png',
      silent: Boolean(opts.silent),
    });
    window.setTimeout(() => n.close(), 7000);
    return true;
  } catch {
    return false;
  }
}

export function playCompletionChime(): void {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.48);
    });
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1500);
  } catch {
    // ignore audio block
  }
}
