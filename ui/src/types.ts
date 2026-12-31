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
  suspect?: boolean;
  warranty?: string;
  warranty_days?: number;
  warranty_hours?: number;
  delivery?: string;
  delivery_mode?: 'account' | 'proxy' | 'invite' | 'seat' | string;
  unit_price?: number;
  stale_days?: number;
  freshness?: string;
  min_qty?: number;
  lowb_id?: string;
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

export interface SearchStreamChunk extends BridgePayload {
  seq: number;
  query: string;
  done_sources: number;
  total_sources: number;
  finished: boolean;
  from_snapshot: boolean;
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
export type SortMode = 'price' | 'unit' | 'trust' | 'new' | 'stock' | 'verified';
export type DensityMode = 'comfortable' | 'compact';

export interface ShopTrustRecord {
  key: string;
  shopName: string;
  status: 'trusted' | 'blocked';
  note?: string;
  updatedAt: number;
}

export interface FilterPreset {
  id: string;
  name: string;
  query: string;
  tierFilter?: number;
  sourceFilter?: string;
  onlyStock?: boolean;
  dropWeb?: boolean;
  dropProxy?: boolean;
  onlyAccount?: boolean;
  onlyWarranty?: boolean;
  dropSuspect?: boolean;
  onlyLong?: boolean;
  pmin?: string;
  pmax?: string;
  subQuery?: string;
  sortMode?: SortMode;
}

export interface WatchRule {
  id: string;
  query: string;
  maxPrice: number;
  tier?: number;
  dropProxy?: boolean;
  onlyWarranty?: boolean;
  enabled: boolean;
  lastTriggeredPrice?: number;
  lastTriggeredAt?: number;
  lastTriggeredTitle?: string;
  lastTriggeredUrl?: string;
}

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
    lowb: boolean;
    aiprobe: boolean;
    priceai: boolean;
    shuka: boolean;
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

export interface SupplierChannel {
  id: string;
  name: string;
  url: string;
  hostname: string;
  platform: string;
  tags: string[];
  mentions_30d: number;
  last_seen: string;
  last_seen_ts: number;
}

export interface RelayChannel {
  id: string;
  name: string;
  url: string;
  hostname: string;
  system: string;
  latency_ms: number;
  uptime_30d: number;
  register_enabled: boolean;
  tags: string[];
}

export interface ChannelsPayload {
  ok: boolean;
  type: 'tg' | 'relays';
  total?: number;
  items: Array<SupplierChannel | RelayChannel>;
  error?: string;
}

export interface TgPreviewResult {
  ok: boolean;
  url: string;
  alive?: boolean;
  title?: string;
  subscribers?: string;
  recent_messages?: string[];
  error?: string;
}

export interface MiniTrendPoint {
  stat_date: string;
  min_price: number;
  median_price: number;
}

export interface MarketCategory {
  code: string;
  name: string;
  platform_key: string;
  count: number;
  in_stock_count: number;
  shop_count: number;
  min_price: number;
  warranty_min_price?: number | null;
  p25_price?: number | null;
  median_price?: number | null;
  trend_delta_pct?: number | null;
  trend_7d: MiniTrendPoint[];
}

export interface MarketCatalogResponse {
  ok: boolean;
  total_products: number;
  total_in_stock: number;
  categories: MarketCategory[];
  error?: string;
}

export interface CategoryTrendPoint {
  stat_date: string;
  product_count: number;
  in_stock_count: number;
  shop_count: number;
  min_price: number;
  p25_price?: number | null;
  median_price?: number | null;
}

export interface CategoryTrendResponse {
  ok: boolean;
  code: string;
  points: CategoryTrendPoint[];
  error?: string;
}

export interface MarketChangeEvent {
  id: number;
  product_id: string;
  product_name: string;
  shop_name: string;
  category_code: string;
  category_name: string;
  change_type: string;
  old_price?: number | null;
  new_price?: number | null;
  price_delta_pct?: number | null;
  old_stock?: number | null;
  new_stock?: number | null;
  observed_at: string;
}

export interface MarketChangesResponse {
  ok: boolean;
  kind: string;
  items: MarketChangeEvent[];
  error?: string;
}

export interface ProductHistoryPoint {
  ts: number;
  date: string;
  price: number;
  stock?: number | null;
  change_type: string;
}

export interface ProductHistoryResponse {
  ok: boolean;
  product_id: string;
  product_url?: string | null;
  points: ProductHistoryPoint[];
  error?: string;
}

declare global {
  interface Window {
    hubForceRefresh?: () => void;
    hubSearch?: (q: string, force?: boolean) => void;
    hubOpenSettings?: () => void;
    hubOpenCommand?: () => void;
    hubSetTheme?: (t: ThemeMode) => void;
  }
}
