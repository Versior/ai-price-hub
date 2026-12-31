use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Offer {
    pub source: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sources: Vec<String>,
    pub title: String,
    pub price: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alt_min_price: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alt_max_price: Option<f64>,
    pub stock: Option<i64>,
    pub shop: String,
    pub shop_host: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shop_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub telegram: Option<String>,
    pub url: String,
    pub updated: String,
    pub updated_ts: i64,
    pub category: String,
    pub in_stock: bool,
    pub tier: i32,
    pub business: bool,
    #[serde(default)]
    pub suspect: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warranty: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warranty_days: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warranty_hours: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delivery: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delivery_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit_price: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stale_days: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub freshness: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_qty: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lowb_id: Option<String>,
    // 实价核验叠加字段
    #[serde(default)]
    pub verified: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub real_price: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub real_max_price: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub real_stock: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub listed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verified_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verify_method: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceStatus {
    pub count: usize,
    pub ok: bool,
    pub throttled: bool,
    pub cooldown: i64,
    pub error: String,
    pub ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopHostQuota {
    pub used_10m: usize,
    pub limit_10m: usize,
    pub used_1h: usize,
    pub limit_1h: usize,
    pub gap_wait: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShieldRules {
    pub same_host_gap_sec: i64,
    pub global_gap_sec: i64,
    pub max_per_10m: usize,
    pub max_per_1h: usize,
    pub cache_ttl_min: i64,
    pub waf_cooldown_min: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShieldStatus {
    pub agg_cooldown: HashMap<String, i64>,
    pub shop_hosts: HashMap<String, ShopHostQuota>,
    pub shop_waf: HashMap<String, i64>,
    pub verify_cache_count: usize,
    pub rules: ShieldRules,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResponse {
    pub items: Vec<Offer>,
    pub status: HashMap<String, SourceStatus>,
    pub cached: bool,
    pub fetched_at: String,
    pub shield: ShieldStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchStreamChunk {
    pub seq: u64,
    pub query: String,
    pub done_sources: usize,
    pub total_sources: usize,
    pub finished: bool,
    pub from_snapshot: bool,
    pub items: Vec<Offer>,
    pub status: HashMap<String, SourceStatus>,
    pub cached: bool,
    pub fetched_at: String,
    pub shield: ShieldStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VerifyEntry {
    pub listed: bool,
    pub in_stock: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub real_price: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_price: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub real_stock: Option<i64>,
    pub verified_at: String,
    pub verified_ts: f64,
    pub method: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VerifyResult {
    pub ok: bool,
    pub url: String,
    #[serde(default)]
    pub from_cache: bool,
    #[serde(default)]
    pub blocked: bool,
    #[serde(default)]
    pub waf: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub http_status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub listed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub in_stock: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub real_price: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_price: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub real_stock: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verified_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub method: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeSettingsPatch {
    pub sources: Option<HashMap<String, bool>>,
    pub max_pages: Option<usize>,
    pub proxy_mode: Option<String>,
    pub proxy_url: Option<String>,
    pub verify_gap_sec: Option<f64>,
    pub verify_max_per_10m: Option<usize>,
    pub verify_cache_min: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SupplierChannel {
    pub id: String,
    pub name: String,
    pub url: String,
    pub hostname: String,
    pub platform: String,
    pub tags: Vec<String>,
    pub mentions_30d: i64,
    pub last_seen: String,
    pub last_seen_ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelayChannel {
    pub id: String,
    pub name: String,
    pub url: String,
    pub hostname: String,
    pub system: String,
    pub latency_ms: i64,
    pub uptime_30d: f64,
    pub register_enabled: bool,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChannelsPayload {
    pub ok: bool,
    #[serde(rename = "type")]
    pub kind: String,
    pub total: usize,
    pub items: Vec<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TgPreviewResult {
    pub ok: bool,
    pub url: String,
    pub alive: bool,
    pub title: String,
    pub subscribers: String,
    pub recent_messages: Vec<String>,
    pub error: String,
}

// ── 新增：大盘 30 天趋势、单品 90 天历史、实时价格异动 ──

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MiniTrendPoint {
    pub stat_date: String,
    pub min_price: f64,
    pub median_price: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarketCategory {
    pub code: String,
    pub name: String,
    pub platform_key: String,
    pub count: i64,
    pub in_stock_count: i64,
    pub shop_count: i64,
    pub min_price: f64,
    pub warranty_min_price: Option<f64>,
    pub p25_price: Option<f64>,
    pub median_price: Option<f64>,
    pub trend_delta_pct: Option<f64>,
    pub trend_7d: Vec<MiniTrendPoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarketCatalogResponse {
    pub ok: bool,
    pub total_products: i64,
    pub total_in_stock: i64,
    pub categories: Vec<MarketCategory>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CategoryTrendPoint {
    pub stat_date: String,
    pub product_count: i64,
    pub in_stock_count: i64,
    pub shop_count: i64,
    pub min_price: f64,
    pub p25_price: Option<f64>,
    pub median_price: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CategoryTrendResponse {
    pub ok: bool,
    pub code: String,
    pub points: Vec<CategoryTrendPoint>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarketChangeEvent {
    pub id: i64,
    pub product_id: String,
    pub product_name: String,
    pub shop_name: String,
    pub category_code: String,
    pub category_name: String,
    pub change_type: String,
    pub old_price: Option<f64>,
    pub new_price: Option<f64>,
    pub price_delta_pct: Option<f64>,
    pub old_stock: Option<i64>,
    pub new_stock: Option<i64>,
    pub observed_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarketChangesResponse {
    pub ok: bool,
    pub kind: String,
    pub items: Vec<MarketChangeEvent>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProductHistoryPoint {
    pub ts: i64,
    pub date: String,
    pub price: f64,
    pub stock: Option<i64>,
    pub change_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProductHistoryResponse {
    pub ok: bool,
    pub product_id: String,
    pub product_url: Option<String>,
    pub points: Vec<ProductHistoryPoint>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}
