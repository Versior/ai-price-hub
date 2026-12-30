export interface OfferItem {
  source: string;
  sources?: string[];
  title: string;
  price: number;
  alt_min_price?: number;
  alt_max_price?: number;
  stock: number | null;
  shop: string;
  shop_host?: string;
  shop_url?: string;
  telegram?: string;
  url: string;
  updated: string;
  updated_ts?: number;
  category: string;
  in_stock: boolean;
  tier: number;
  business: boolean;
  stale_days?: number;
  freshness?: string;
  min_qty?: number;
  // 实价核验叠加字段
  verified?: boolean;
  real_price?: number;
  real_max_price?: number;
  real_stock?: number | null;
  listed?: boolean;
  verified_at?: string;
  verify_method?: string;
}

export interface SourceStatus {
  count: number;
  ok: boolean;
  throttled?: boolean;
  cooldown?: number;
  error?: string;
  ms?: number;
}

export interface ShopHostQuota {
  used_10m: number;
  limit_10m: number;
  used_1h: number;
  limit_1h: number;
  gap_wait: number;
}

export interface ShieldStatus {
  agg_cooldown: Record<string, number>;
  shop_hosts: Record<string, ShopHostQuota>;
  shop_waf: Record<string, number>;
  verify_cache_count: number;
  rules: {
    same_host_gap_sec: number;
    global_gap_sec: number;
    max_per_10m: number;
    max_per_1h: number;
    cache_ttl_min: number;
    waf_cooldown_min: number;
  };
}

export interface BridgePayload {
  items: OfferItem[];
  status: Record<string, SourceStatus>;
  cached?: boolean;
  fetched_at?: string;
  shield?: ShieldStatus;
}

export interface VerifyResult {
  ok: boolean;
  url: string;
  from_cache?: boolean;
  blocked?: boolean;
  waf?: boolean;
  retry_after?: number;
  http_status?: number;
  error?: string;
  listed?: boolean;
  in_stock?: boolean;
  real_price?: number;
  max_price?: number;
  real_stock?: number | null;
  verified_at?: string;
  method?: string;
}

export type ThemeMode = 'system' | 'light' | 'dark';
export type SortMode = 'price' | 'new' | 'stock' | 'verified';
export type DensityMode = 'comfortable' | 'compact';

export interface AppSettings {
  defaultQuery: string;
  defaultMinPrice: string;
  defaultSort: SortMode;
  density: DensityMode;
  theme: ThemeMode;
  quickQueries: string[];
  sources: {
    cardnav: boolean;
    ldxp: boolean;
    aiprobe: boolean;
    priceai: boolean;
    business: boolean;
  };
  maxPages: number;
  proxyMode: 'system' | 'custom';
  proxyUrl: string;
  verifyGapSec: number;
  verifyMaxPer10m: number;
  verifyCacheMin: number;
}

export interface FavoriteRecord {
  url: string;
  title: string;
  shop: string;
  savedPrice: number;
  savedAt: number;
}

export interface PricePoint {
  ts: number;
  price: number;
  verified?: boolean;
}

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        search?: { postMessage: (msg: { q: string; force?: boolean }) => void };
        verify?: { postMessage: (msg: { url: string }) => void };
        shield?: { postMessage: (msg: { action: 'get' | 'clear_cache' }) => void };
        settings?: { postMessage: (msg: Partial<AppSettings>) => void };
        openExternal?: { postMessage: (msg: { url: string }) => void };
      };
    };
    // Windows WebView2 Go Bind 桥接函数
    hubWinSearch?: (q: string, force: boolean) => void;
    hubWinVerify?: (url: string) => void;
    hubWinShield?: (action: string) => void;
    hubWinSettings?: (json: string) => void;
    hubWinOpenExternal?: (url: string) => void;
    // 统一原生 → 前端回调
    hubRender?: (payload: BridgePayload) => void;
    hubError?: (msg: string) => void;
    hubVerifyResult?: (res: VerifyResult) => void;
    hubShield?: (shield: ShieldStatus) => void;
    hubForceRefresh?: () => void;
    hubSearch?: (q: string, force?: boolean) => void;
    hubOpenSettings?: () => void;
    hubOpenCommand?: () => void;
    hubSetTheme?: (t: ThemeMode) => void;
  }
}
