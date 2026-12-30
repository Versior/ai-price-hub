import type { AppSettings, FavoriteRecord, OfferItem, PricePoint } from '@/types';
import { effectivePrice, effectiveStock, fmtPrice } from '@/lib/utils';

const SETTINGS_KEY = 'aph_settings_v3';
const FAVS_KEY = 'aph_favorites_v3';
const HISTORY_KEY = 'aph_price_history_v3';
const SEARCH_HIST_KEY = 'aph_search_history_v3';

export const DEFAULT_SETTINGS: AppSettings = {
  defaultQuery: 'team',
  defaultMinPrice: '5',
  defaultSort: 'price',
  density: 'comfortable',
  theme: 'system',
  quickQueries: ['team', 'team 5x', 'business', 'codex', 'claude', 'plus', 'gemini'],
  sources: {
    cardnav: true,
    ldxp: true,
    lowb: true,
    aiprobe: true,
    priceai: true,
    shuka: true,
    business: true,
  },
  maxPages: 3,
  proxyMode: 'system',
  proxyUrl: '',
  verifyGapSec: 8,
  verifyMaxPer10m: 5,
  verifyCacheMin: 30,
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      sources: { ...DEFAULT_SETTINGS.sources, ...(parsed.sources || {}) },
      quickQueries:
        Array.isArray(parsed.quickQueries) && parsed.quickQueries.length > 0
          ? parsed.quickQueries
          : DEFAULT_SETTINGS.quickQueries,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // ignore quota errors
  }
}

export function loadFavorites(): Record<string, FavoriteRecord> {
  try {
    const raw = localStorage.getItem(FAVS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveFavorites(favs: Record<string, FavoriteRecord>): void {
  try {
    localStorage.setItem(FAVS_KEY, JSON.stringify(favs));
  } catch {
    // ignore
  }
}

export function loadPriceHistory(): Record<string, PricePoint[]> {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function recordPricePoints(
  existing: Record<string, PricePoint[]>,
  items: OfferItem[]
): Record<string, PricePoint[]> {
  const now = Math.floor(Date.now() / 1000);
  let changed = false;
  const next = { ...existing };

  for (const item of items) {
    if (item.listed === false) continue;
    const key = item.url.toLowerCase();
    const price = Number(effectivePrice(item).toFixed(2));
    if (!isFinite(price) || price <= 0) continue;
    const list = next[key] ? [...next[key]] : [];
    const last = list[list.length - 1];
    // 同一价格且间隔小于 20 分钟不重复记录；价格变化或已核实立刻记录
    if (
      !last ||
      Math.abs(last.price - price) >= 0.01 ||
      (item.verified && !last.verified) ||
      now - last.ts >= 1200
    ) {
      list.push({ ts: now, price, verified: !!item.verified });
      if (list.length > 30) list.splice(0, list.length - 30);
      next[key] = list;
      changed = true;
    }
  }

  if (changed) {
    // 限制最多保留 1500 个商品历史
    const keys = Object.keys(next);
    if (keys.length > 1500) {
      keys
        .sort((a, b) => {
          const ta = next[a]?.[next[a].length - 1]?.ts || 0;
          const tb = next[b]?.[next[b].length - 1]?.ts || 0;
          return ta - tb;
        })
        .slice(0, keys.length - 1200)
        .forEach((k) => delete next[k]);
    }
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  return changed ? next : existing;
}

export function clearPriceHistory(): void {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // ignore
  }
}

export function loadSearchHistory(): string[] {
  try {
    const raw = localStorage.getItem(SEARCH_HIST_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function pushSearchHistory(q: string): string[] {
  const clean = q.trim();
  if (!clean) return loadSearchHistory();
  const prev = loadSearchHistory().filter((x) => x.toLowerCase() !== clean.toLowerCase());
  const next = [clean, ...prev].slice(0, 10);
  try {
    localStorage.setItem(SEARCH_HIST_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function exportAsCSV(rows: OfferItem[], query: string): void {
  const header = ['价格(¥)', '状态', '倍率', 'Business', '商品名', '店铺', '库存', '来源', '更新时间', '链接'];
  const escCsv = (v: string | number | null | undefined) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    header.join(','),
    ...rows.map((r) =>
      [
        fmtPrice(effectivePrice(r)),
        r.listed === false ? '已下架' : r.verified ? '已核实实价' : '采集价',
        r.tier ? `${r.tier}x` : '',
        r.business ? '是' : '',
        r.title,
        r.shop,
        effectiveStock(r) ?? '未报',
        r.source,
        r.verified_at || r.updated || '',
        r.url,
      ]
        .map(escCsv)
        .join(',')
    ),
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ai-price-hub-${query.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}-${new Date()
    .toISOString()
    .slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatMarkdownTable(rows: OfferItem[]): string {
  const top = rows.slice(0, 30);
  const lines = [
    '| 价格 | 倍率 | 商品 | 店铺 | 库存 | 来源 |',
    '| ---: | :---: | :--- | :--- | ---: | :---: |',
    ...top.map((r) => {
      const p = `¥${fmtPrice(effectivePrice(r))}${r.verified ? ' ✓' : ''}`;
      const tier = r.tier ? `${r.tier}x` : '—';
      const title = `[${r.title.replace(/\|/g, '\\|').slice(0, 60)}](${r.url})`;
      const shop = (r.shop || '—').replace(/\|/g, '\\|');
      const stock = effectiveStock(r) ?? '未报';
      return `| ${p} | ${tier} | ${title} | ${shop} | ${stock} | ${r.source} |`;
    }),
  ];
  return lines.join('\n');
}
