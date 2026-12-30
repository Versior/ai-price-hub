import type { AppSettings } from '@/types';

export const IS_MAC =
  typeof navigator !== 'undefined' && /mac|darwin/i.test(navigator.platform || navigator.userAgent);

export const MOD_KEY = IS_MAC ? '⌘' : 'Ctrl+';

export function hasNativeBridge(): boolean {
  return Boolean(
    window.webkit?.messageHandlers?.search ||
      typeof window.hubWinSearch === 'function'
  );
}

export function isMacNative(): boolean {
  return Boolean(window.webkit?.messageHandlers?.search);
}

export function postSearch(q: string, force = false): boolean {
  if (window.webkit?.messageHandlers?.search) {
    window.webkit.messageHandlers.search.postMessage({ q, force });
    return true;
  }
  if (typeof window.hubWinSearch === 'function') {
    window.hubWinSearch(q, force);
    return true;
  }
  return false;
}

export function postVerify(url: string): boolean {
  if (window.webkit?.messageHandlers?.verify) {
    window.webkit.messageHandlers.verify.postMessage({ url });
    return true;
  }
  if (typeof window.hubWinVerify === 'function') {
    window.hubWinVerify(url);
    return true;
  }
  return false;
}

export function postShield(action: 'get' | 'clear_cache'): void {
  if (window.webkit?.messageHandlers?.shield) {
    window.webkit.messageHandlers.shield.postMessage({ action });
    return;
  }
  if (typeof window.hubWinShield === 'function') {
    window.hubWinShield(action);
  }
}

export function postSettings(settings: AppSettings): void {
  const payload = {
    sources: settings.sources,
    maxPages: settings.maxPages,
    proxyMode: settings.proxyMode,
    proxyUrl: settings.proxyUrl,
    verifyGapSec: settings.verifyGapSec,
    verifyMaxPer10m: settings.verifyMaxPer10m,
    verifyCacheMin: settings.verifyCacheMin,
  };
  if (window.webkit?.messageHandlers?.settings) {
    window.webkit.messageHandlers.settings.postMessage(payload);
    return;
  }
  if (typeof window.hubWinSettings === 'function') {
    window.hubWinSettings(JSON.stringify(payload));
  }
}

export function postChannels(type: 'tg' | 'relays', force = false): boolean {
  if (window.webkit?.messageHandlers?.channels) {
    window.webkit.messageHandlers.channels.postMessage({ type, force });
    return true;
  }
  if (typeof window.hubWinChannels === 'function') {
    window.hubWinChannels(type, force);
    return true;
  }
  return false;
}

export function postTgPreview(url: string): boolean {
  if (window.webkit?.messageHandlers?.tgPreview) {
    window.webkit.messageHandlers.tgPreview.postMessage({ url });
    return true;
  }
  if (typeof window.hubWinTgPreview === 'function') {
    window.hubWinTgPreview(url);
    return true;
  }
  return false;
}

export function openExternalURL(url: string): void {
  const safe = (url || '').trim();
  if (!/^https?:\/\//i.test(safe)) return;
  if (window.webkit?.messageHandlers?.openExternal) {
    window.webkit.messageHandlers.openExternal.postMessage({ url: safe });
    return;
  }
  if (typeof window.hubWinOpenExternal === 'function') {
    window.hubWinOpenExternal(safe);
    return;
  }
  window.open(safe, '_blank', 'noopener,noreferrer');
}
