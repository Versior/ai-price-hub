import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { OfferItem } from '@/types';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function effectivePrice(item: OfferItem): number {
  if (item.verified && typeof item.real_price === 'number' && isFinite(item.real_price)) {
    return item.real_price;
  }
  return item.price;
}

export function effectiveStock(item: OfferItem): number | null {
  if (item.verified && typeof item.real_stock === 'number') {
    return item.real_stock;
  }
  return typeof item.stock === 'number' ? item.stock : null;
}

export function fmtPrice(p: number | null | undefined): string {
  if (typeof p !== 'number' || !isFinite(p)) return '—';
  return Number.isInteger(p) ? String(p) : Number(p.toFixed(2)).toString();
}

export function fmtMs(ms?: number): string {
  if (typeof ms !== 'number' || ms <= 0) return '';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

export function hostFromURL(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function safeHttpURL(url: string): string {
  const s = (url || '').trim();
  return /^https?:\/\//i.test(s) ? s : '#';
}

export interface FreshnessInfo {
  label: string;
  level: 'fresh' | 'normal' | 'stale';
}

export function getFreshness(item: OfferItem, nowSec: number): FreshnessInfo {
  if (item.verified && item.verified_at) {
    return { label: `刚核实 · ${item.verified_at.slice(11, 16)}`, level: 'fresh' };
  }
  if (typeof item.stale_days === 'number' && item.stale_days > 0) {
    return { label: `陈旧 ${item.stale_days} 天`, level: 'stale' };
  }
  const ts = item.updated_ts || 0;
  if (ts > 0) {
    const diff = Math.max(0, nowSec - ts);
    if (diff < 180) return { label: '刚刚更新', level: 'fresh' };
    if (diff < 3600) return { label: `${Math.floor(diff / 60)} 分钟前`, level: 'fresh' };
    if (diff < 21600) return { label: `${Math.floor(diff / 3600)} 小时前`, level: 'normal' };
    if (diff < 86400) return { label: `${Math.floor(diff / 3600)} 小时前`, level: 'normal' };
    const days = Math.floor(diff / 86400);
    return { label: `${days} 天前（可能滞后）`, level: 'stale' };
  }
  if (item.freshness === 'fresh') return { label: '近期有效', level: 'fresh' };
  if (item.updated) return { label: item.updated.slice(5, 16), level: 'normal' };
  return { label: '时间未报', level: 'normal' };
}

export function hasSourceSpread(item: OfferItem): boolean {
  return (
    typeof item.alt_min_price === 'number' &&
    typeof item.alt_max_price === 'number' &&
    item.alt_max_price - item.alt_min_price >= 0.5
  );
}

export const SOURCE_LABELS: Record<string, string> = {
  ldxp: '链动',
  tg: 'TG 渠道',
  lowb: 'LowB',
  shuka: '数卡',
  priceai: 'PriceAI',
  cardnav: 'CardNav',
  aiprobe: 'AIProbe',
  business: 'Business',
};

export function sourceDisplayName(key: string): string {
  return SOURCE_LABELS[key] || key;
}

export function isTgOffer(item: Pick<OfferItem, 'telegram' | 'shop_host' | 'url'>): boolean {
  if (item.telegram && item.telegram.trim().length > 0) return true;
  const host = (item.shop_host || '').toLowerCase();
  if (host === 't.me' || host === 'telegram.me' || host.endsWith('.t.me')) return true;
  return /^https?:\/\/(t\.me|telegram\.me)\//i.test(item.url);
}

export function shopTrustKey(item: Pick<OfferItem, 'shop' | 'shop_host' | 'url'>): string {
  const s = (item.shop || '').trim().toLowerCase();
  if (s && s !== '—') return `shop:${s}`;
  const h = (item.shop_host || hostFromURL(item.url)).toLowerCase();
  return h ? `host:${h}` : '';
}

export function effectiveUnitPrice(item: OfferItem): number | null {
  const p = effectivePrice(item);
  if (item.tier > 1 && isFinite(p) && p > 0) {
    return Number((p / item.tier).toFixed(2));
  }
  return null;
}

export function deliveryModeBadge(
  mode?: string
): { label: string; variant: 'emerald' | 'amber' | 'sky' | 'violet' } | null {
  switch (mode) {
    case 'account':
      return { label: '账密号', variant: 'emerald' };
    case 'proxy':
      return { label: '仅反代', variant: 'amber' };
    case 'invite':
      return { label: '代充/链接', variant: 'sky' };
    case 'seat':
      return { label: '拼车位', variant: 'violet' };
    default:
      return null;
  }
}

export function warrantyDaysLabel(
  days?: number,
  raw?: string,
  hours?: number
): { text: string; bad: boolean } | null {
  if (typeof days === 'number' && days < 0) return { text: '无质保', bad: true };
  if (typeof hours === 'number' && hours > 0) return { text: `保${hours}h`, bad: false };
  if (typeof days === 'number') {
    if (days === 0) return { text: '保首登', bad: false };
    if (days === 1) return { text: '保1天', bad: false };
    if (days >= 365) return { text: '翻车包补', bad: false };
    return { text: `保${days}天`, bad: false };
  }
  if (raw && raw.trim()) return { text: `保${raw.trim()}`, bad: false };
  return null;
}
