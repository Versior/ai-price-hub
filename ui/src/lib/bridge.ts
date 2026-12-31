import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AppSettings,
  BridgePayload,
  CategoryTrendResponse,
  ChannelsPayload,
  MarketCatalogResponse,
  MarketChangesResponse,
  ProductHistoryResponse,
  SearchStreamChunk,
  ShieldStatus,
  TgPreviewResult,
  VerifyResult,
} from '@/types';

export const IS_MAC =
  typeof navigator !== 'undefined' && /mac|darwin/i.test(navigator.platform || navigator.userAgent);

export const MOD_KEY = IS_MAC ? '⌘' : 'Ctrl+';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function isMacNative(): boolean {
  return IS_MAC && isTauriRuntime();
}

export async function invokeSearch(q: string, force = false): Promise<BridgePayload> {
  if (isTauriRuntime()) {
    return invoke<BridgePayload>('search_all', { q, force });
  }
  const res = await fetch('/api/search?q=' + encodeURIComponent(q) + (force ? '&force=1' : ''));
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '搜索失败');
  return data;
}

export async function invokeSearchStream(
  seq: number,
  q: string,
  force = false
): Promise<BridgePayload> {
  if (isTauriRuntime()) {
    return invoke<BridgePayload>('search_stream', { seq, q, force });
  }
  return invokeSearch(q, force);
}

export async function invokeGetSnapshot(q: string): Promise<BridgePayload | null> {
  if (!isTauriRuntime()) return null;
  try {
    return await invoke<BridgePayload | null>('get_search_snapshot', { q });
  } catch {
    return null;
  }
}

export async function listenSearchChunk(
  cb: (chunk: SearchStreamChunk) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<SearchStreamChunk>('search-chunk', (ev) => {
    if (ev.payload) cb(ev.payload);
  });
}

export async function invokeNativeNotify(title: string, body: string): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invoke('send_native_notification', { title, body });
  } catch {
    // ignore
  }
}

export async function invokeVerify(url: string): Promise<VerifyResult> {
  if (isTauriRuntime()) {
    return invoke<VerifyResult>('verify_offer', { url });
  }
  return { ok: false, url, error: '请在桌面客户端内使用单条实价核验' };
}

export async function invokeGetShield(): Promise<ShieldStatus | null> {
  if (!isTauriRuntime()) return null;
  return invoke<ShieldStatus>('get_shield');
}

export async function invokeClearVerifyCache(): Promise<ShieldStatus | null> {
  if (!isTauriRuntime()) return null;
  return invoke<ShieldStatus>('clear_verify_cache');
}

export async function invokeApplySettings(settings: AppSettings): Promise<ShieldStatus | null> {
  if (!isTauriRuntime()) return null;
  return invoke<ShieldStatus>('apply_settings', {
    patch: {
      sources: settings.sources,
      maxPages: settings.maxPages,
      proxyMode: settings.proxyMode,
      proxyUrl: settings.proxyUrl,
      verifyGapSec: settings.verifyGapSec,
      verifyMaxPer10m: settings.verifyMaxPer10m,
      verifyCacheMin: settings.verifyCacheMin,
    },
  });
}

export async function invokeChannels(
  kind: 'tg' | 'relays',
  force = false
): Promise<ChannelsPayload> {
  if (!isTauriRuntime()) {
    return { ok: false, type: kind, items: [], error: '请在桌面客户端内查看渠道目录' };
  }
  return invoke<ChannelsPayload>('fetch_channels', { kind, force });
}

export async function invokeTgPreview(url: string): Promise<TgPreviewResult> {
  if (!isTauriRuntime()) {
    return { ok: false, url, error: '请在桌面客户端内验证 TG 频道' };
  }
  return invoke<TgPreviewResult>('verify_tg_channel', { url });
}

export async function invokeMarketCatalog(force = false): Promise<MarketCatalogResponse> {
  if (!isTauriRuntime()) {
    return { ok: false, total_products: 0, total_in_stock: 0, categories: [], error: '仅桌面端可用' };
  }
  return invoke<MarketCatalogResponse>('fetch_market_catalog', { force });
}

export async function invokeCategoryTrend(
  code: string,
  days = 30
): Promise<CategoryTrendResponse> {
  if (!isTauriRuntime()) {
    return { ok: false, code, points: [], error: '仅桌面端可用' };
  }
  return invoke<CategoryTrendResponse>('fetch_category_trend', { code, days });
}

export async function invokeMarketChanges(kind = 'price_drop'): Promise<MarketChangesResponse> {
  if (!isTauriRuntime()) {
    return { ok: false, kind, items: [], error: '仅桌面端可用' };
  }
  return invoke<MarketChangesResponse>('fetch_market_changes', { kind });
}

export async function invokeProductHistory(
  productId: string,
  days = 90
): Promise<ProductHistoryResponse> {
  if (!isTauriRuntime()) {
    return { ok: false, product_id: productId, points: [], error: '仅桌面端可用' };
  }
  return invoke<ProductHistoryResponse>('fetch_product_history', { productId, days });
}

export function openExternalURL(url: string): void {
  const safe = (url || '').trim();
  if (!/^https?:\/\//i.test(safe)) return;
  if (isTauriRuntime()) {
    invoke('open_external', { url: safe }).catch(() => {});
    return;
  }
  window.open(safe, '_blank', 'noopener,noreferrer');
}
